using System.Collections.Concurrent;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Server.Kestrel.Core;

namespace Parachute.Win;

public sealed class ProtocolEngine : IAsyncDisposable
{
    private const int ChunkBytes = 2 * 1024 * 1024; // 2 MB verified chunks for pause/resume
    private const int StreamBufferBytes = 256 * 1024; // 256 KB streaming buffer for large files
    private const long FreeSpaceReserveBytes = 64L * 1024 * 1024; // 64 MB safety reserve

    private sealed class IncomingSession
    {
        public string SessionId { get; init; } = "";
        public PeerDevice Peer { get; init; } = new();
        public Dictionary<string, StagedItem> Files { get; init; } = new();
        public Dictionary<string, string> Tokens { get; init; } = new();
        public ConcurrentDictionary<string, string> PartPaths { get; } = new();
        public ConcurrentDictionary<string, long> FileMaxEnd { get; } = new();
        public ConcurrentDictionary<string, object> FileLocks { get; } = new();
        public TaskCompletionSource<(bool Accepted, string? Error)> Decision { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public HashSet<string> CompletedFiles { get; } = new();
        public long BytesReceived;
        public long LastProgressMs;
        public long TotalBytes;
        public bool Cancelled;
        public string? Pin;
    }

    private readonly SettingsStore _store;
    private readonly X509Certificate2 _cert;
    private readonly HttpClient _http;
    private readonly ConcurrentDictionary<string, PeerDevice> _peers = new();
    private readonly ConcurrentDictionary<string, IncomingSession> _incomingSessions = new();
    private readonly List<StagedItem> _staged = new();
    private readonly object _stagedLock = new();

    private WebApplication? _webApp;
    private UdpClient? _udp;
    private CancellationTokenSource? _loopCts;
    private CancellationTokenSource? _sendCts;
    private System.Threading.Timer? _qrTimer;
    private System.Threading.Timer? _announceTimer;
    private IncomingSession? _pendingIncoming;
    private ActiveTransferDto? _activeTransfer;
    private bool _serverRunning;
    private string? _serverError;
    private bool _scanning;
    private bool _paused;
    private string _qrToken = "";
    private long _qrExpiresAt;
    private string? _lastSendTargetIp;
    private int _lastSendTargetPort;
    private string _lastSendTargetProto = "https";

    public string Fingerprint { get; }
    public event Action? StateChanged;
    public event Action<string>? Notify;
    public event Action<string>? ClipboardTextReceived;

    public ProtocolEngine(SettingsStore store)
    {
        _store = store;
        (_cert, Fingerprint) = CertHelper.LoadOrCreateCertificate(_store.DataDirectory);

        var handler = new HttpClientHandler
        {
            ServerCertificateCustomValidationCallback = (_, _, _, _) => true,
        };
        _http = new HttpClient(handler) { Timeout = TimeSpan.FromMinutes(30) };
        RotateQrToken(raise: false);
    }

    public async Task StartAsync()
    {
        await StopAsync();
        _loopCts = new CancellationTokenSource();
        _serverError = null;

        try
        {
            var builder = WebApplication.CreateBuilder();
            builder.WebHost.ConfigureKestrel(opts =>
            {
                opts.Limits.MaxRequestBodySize = null;
                opts.ListenAnyIP(_store.Settings.Port, listenOpts =>
                {
                    listenOpts.Protocols = HttpProtocols.Http1;
                    if (_store.Settings.Protocol == "https")
                    {
                        listenOpts.UseHttps(_cert);
                    }
                });
            });

            _webApp = builder.Build();
            MapRoutes(_webApp);
            await _webApp.StartAsync(_loopCts.Token);
            _serverRunning = true;
        }
        catch (Exception ex)
        {
            _serverRunning = false;
            _serverError = $"Could not listen on port {_store.Settings.Port}: {ex.Message}";
        }

        StartMulticastListener(_loopCts.Token);
        _qrTimer?.Dispose();
        _qrTimer = new System.Threading.Timer(_ =>
        {
            if (_store.Settings.WebShareEnabled && DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() >= _qrExpiresAt)
            {
                RotateQrToken();
            }
        }, null, TimeSpan.FromSeconds(1), TimeSpan.FromSeconds(1));

        _announceTimer?.Dispose();
        _announceTimer = new System.Threading.Timer(_ =>
        {
            _ = SendMulticastBurstAsync(1);
        }, null, TimeSpan.FromSeconds(5), TimeSpan.FromSeconds(6));

        RaiseChanged();
        _ = Task.Run(() => ScanNetworkAsync());
    }

    public async Task StopAsync()
    {
        _loopCts?.Cancel();
        _qrTimer?.Dispose();
        _qrTimer = null;
        _announceTimer?.Dispose();
        _announceTimer = null;
        try { _udp?.Close(); _udp?.Dispose(); } catch { }
        _udp = null;

        if (_webApp != null)
        {
            try { await _webApp.StopAsync(); await _webApp.DisposeAsync(); } catch { }
            _webApp = null;
        }
        _serverRunning = false;
    }

    public void RotateQrToken(bool raise = true)
    {
        const string alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
        var buf = new byte[8];
        RandomNumberGenerator.Fill(buf);
        var chars = new char[8];
        for (int i = 0; i < 8; i++) chars[i] = alphabet[buf[i] % alphabet.Length];
        _qrToken = new string(chars);
        _qrExpiresAt = DateTimeOffset.UtcNow.AddSeconds(60).ToUnixTimeMilliseconds();
        if (raise) RaiseChanged();
    }

    private bool IsValidQrToken(string token) =>
        _store.Settings.WebShareEnabled &&
        !string.IsNullOrEmpty(token) &&
        string.Equals(token, _qrToken, StringComparison.OrdinalIgnoreCase) &&
        DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() <= _qrExpiresAt;

    private void MapRoutes(WebApplication app)
    {
        app.MapGet("/api/parachute/v2/info", (Func<IResult>)(() => Results.Json(BuildRegisterPayload(false))));
        app.MapPost("/api/parachute/v2/register", (Func<HttpContext, Task<IResult>>)(async ctx =>
        {
            await HandleRegisterAsync(ctx);
            return Results.Json(BuildRegisterPayload(false));
        }));
        app.MapPost("/api/parachute/v2/prepare-upload", (Func<HttpContext, Task<IResult>>)HandlePrepareUploadAsync);
        app.MapPost("/api/parachute/v2/upload", (Func<HttpContext, Task<IResult>>)HandleUploadAsync);
        app.MapPost("/api/parachute/v2/cancel", (Func<HttpContext, IResult>)HandleCancelAsync);
        app.MapPost("/api/parachute/v2/clipboard", (Func<HttpContext, Task<IResult>>)HandleClipboardPushAsync);
        app.MapPost("/api/parachute/v2/prepare-download", (Func<HttpContext, IResult>)HandlePrepareDownloadAsync);
        app.MapGet("/api/parachute/v2/download", (Func<HttpContext, IResult>)HandleDownloadAsync);

        // Rotating 60-second QR Drop landing route
        app.MapGet("/q/{token}", (Func<string, IResult>)(token =>
        {
            if (!IsValidQrToken(token))
            {
                return Results.Content(BuildExpiredHtml(), "text/html; charset=utf-8", statusCode: StatusCodes.Status410Gone);
            }
            return Results.Content(BuildQrDropHtml(token), "text/html; charset=utf-8");
        }));

        app.MapGet("/q/{token}/info", (Func<string, IResult>)(token =>
        {
            if (!IsValidQrToken(token))
            {
                return Results.StatusCode(StatusCodes.Status410Gone);
            }
            return Results.Json(BuildRegisterPayload(false));
        }));
    }

    private object BuildRegisterPayload(bool announce) => new
    {
        alias = _store.Settings.Alias,
        avatar = _store.Settings.Avatar,
        version = "2.0",
        deviceModel = _store.Settings.DeviceModel,
        deviceType = _store.Settings.DeviceType,
        fingerprint = Fingerprint,
        port = _store.Settings.Port,
        protocol = _store.Settings.Protocol,
        download = _store.Settings.WebShareEnabled,
        announce,
    };

    private async Task HandleRegisterAsync(HttpContext ctx)
    {
        try
        {
            var node = await JsonNode.ParseAsync(ctx.Request.Body);
            if (node is null) return;
            var remoteIp = ctx.Connection.RemoteIpAddress?.MapToIPv4().ToString() ?? "";
            UpsertPeerFromJson(node, remoteIp);
        }
        catch { }
    }

    private async Task<IResult> HandleClipboardPushAsync(HttpContext ctx)
    {
        try
        {
            var node = await JsonNode.ParseAsync(ctx.Request.Body);
            var text = node?["text"]?.GetValue<string>() ?? "";
            var sender = node?["alias"]?.GetValue<string>() ?? "Favorite device";
            if (!string.IsNullOrEmpty(text) && _store.Settings.ClipboardAutoSync)
            {
                ClipboardTextReceived?.Invoke(text);
                Notify?.Invoke($"Clipboard synced from {sender}");
            }
            return Results.Ok();
        }
        catch
        {
            return Results.BadRequest();
        }
    }

    private async Task<IResult> HandlePrepareUploadAsync(HttpContext ctx)
    {
        try
        {
            var body = await JsonNode.ParseAsync(ctx.Request.Body);
            if (body is null) return Results.BadRequest(new { message = "Invalid request" });

            var remoteIp = ctx.Connection.RemoteIpAddress?.MapToIPv4().ToString() ?? "";
            var infoNode = body["info"];
            var filesNode = body["files"]?.AsObject();
            if (filesNode is null || filesNode.Count == 0)
                return Results.BadRequest(new { message = "No files provided" });

            var peer = new PeerDevice
            {
                Id = infoNode?["fingerprint"]?.GetValue<string>() ?? $"{remoteIp}:{infoNode?["port"]?.GetValue<int>() ?? 53317}",
                Alias = infoNode?["alias"]?.GetValue<string>() ?? remoteIp,
                Avatar = infoNode?["avatar"]?.GetValue<string>() ?? "boy_01.png",
                Version = infoNode?["version"]?.GetValue<string>() ?? "2.0",
                DeviceModel = infoNode?["deviceModel"]?.GetValue<string>() ?? "",
                DeviceType = infoNode?["deviceType"]?.GetValue<string>() ?? "mobile",
                Fingerprint = infoNode?["fingerprint"]?.GetValue<string>() ?? "",
                Ip = remoteIp,
                Port = infoNode?["port"]?.GetValue<int>() ?? 53317,
                Protocol = infoNode?["protocol"]?.GetValue<string>() ?? "https",
                LastSeen = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
            };

            var files = new Dictionary<string, StagedItem>();
            var tokens = new Dictionary<string, string>();
            long totalSize = 0;

            foreach (var kv in filesNode)
            {
                var f = kv.Value;
                if (f is null) continue;
                var id = f["id"]?.GetValue<string>() ?? kv.Key;
                var name = SanitizeFileName(f["fileName"]?.GetValue<string>() ?? id);
                var size = f["size"]?.GetValue<long>() ?? 0;
                var mime = f["fileType"]?.GetValue<string>() ?? "application/octet-stream";
                var preview = f["preview"]?.GetValue<string>();
                var thumb = f["thumbDataUrl"]?.GetValue<string>();
                var pages = f["pageCount"]?.GetValue<int>();
                var lastModMs = f["lastModifiedMs"]?.GetValue<long>();
                var isText = preview != null || (mime.StartsWith("text/", StringComparison.OrdinalIgnoreCase) && size < 262144);
                files[id] = new StagedItem
                {
                    Id = id,
                    FileName = name,
                    Size = size,
                    FileType = mime,
                    IsText = isText,
                    Preview = preview,
                    ThumbDataUrl = thumb,
                    PageCount = pages,
                    LastModifiedMs = lastModMs,
                };
                tokens[id] = Guid.NewGuid().ToString();
                totalSize += size;
            }

            if (!HasFreeSpaceForTransfer(_store.Settings.DownloadFolder, totalSize))
            {
                return Results.Json(new { message = "Not enough free disk space to save these files." }, statusCode: StatusCodes.Status507InsufficientStorage);
            }

            var sessionId = Guid.NewGuid().ToString();
            var session = new IncomingSession
            {
                SessionId = sessionId,
                Peer = peer,
                Files = files,
                Tokens = tokens,
                TotalBytes = totalSize,
                Pin = _store.Settings.RequirePin ? _store.Settings.PinCode : null,
            };

            _incomingSessions[sessionId] = session;

            var isFav = _store.Favorites.Any(f =>
                (!string.IsNullOrEmpty(peer.Fingerprint) && f.Fingerprint == peer.Fingerprint) ||
                (f.Ip == peer.Ip && f.Port == peer.Port));

            var autoAccept = (_store.Settings.QuickSave == "all") ||
                             (_store.Settings.QuickSave == "favorites" && isFav);

            if (autoAccept && !_store.Settings.RequirePin)
            {
                BeginReceivingSession(session);
                session.Decision.TrySetResult((true, null));
            }
            else
            {
                _pendingIncoming = session;
                Notify?.Invoke($"Incoming transfer from {peer.Alias}");
                RaiseChanged();
            }

            var (accepted, err) = await session.Decision.Task;
            _pendingIncoming = null;

            if (!accepted)
            {
                _incomingSessions.TryRemove(sessionId, out _);
                _store.AddHistory(new HistoryEntry
                {
                    Id = sessionId,
                    Direction = "receive",
                    PeerAlias = peer.Alias,
                    PeerAvatar = peer.Avatar,
                    PeerIp = peer.Ip,
                    FileNames = files.Values.Select(x => x.FileName).ToList(),
                    TotalBytes = totalSize,
                    Status = "declined",
                    Timestamp = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
                });
                RaiseChanged();
                return Results.StatusCode(err == "pin" ? StatusCodes.Status401Unauthorized : StatusCodes.Status403Forbidden);
            }

            return Results.Json(new { sessionId, files = tokens });
        }
        catch (Exception ex)
        {
            return Results.Problem(ex.Message);
        }
    }

    private void BeginReceivingSession(IncomingSession session)
    {
        _activeTransfer = new ActiveTransferDto
        {
            SessionId = session.SessionId,
            Direction = "receive",
            PeerAlias = session.Peer.Alias,
            PeerAvatar = session.Peer.Avatar,
            PeerIp = session.Peer.Ip,
            Status = "active",
            TotalBytes = session.TotalBytes,
            TransferredBytes = 0,
            Resumable = true,
            SavedFolder = _store.Settings.DownloadFolder,
            Files = session.Files.Values.Select(f => new TransferFileProgressDto
            {
                Id = f.Id,
                FileName = f.FileName,
                Size = f.Size,
                Status = "pending",
                TotalChunks = Math.Max(1, (int)Math.Ceiling((double)Math.Max(1, f.Size) / ChunkBytes)),
            }).ToList(),
        };
        RaiseChanged();
    }

    public void RespondIncoming(string sessionId, bool accept, string? pin)
    {
        if (!_incomingSessions.TryGetValue(sessionId, out var session)) return;
        if (accept && !string.IsNullOrEmpty(session.Pin) && pin != session.Pin)
        {
            Notify?.Invoke("Incorrect PIN code");
            return;
        }
        if (accept) BeginReceivingSession(session);
        session.Decision.TrySetResult((accept, null));
        RaiseChanged();
    }

    private async Task<IResult> HandleUploadAsync(HttpContext ctx)
    {
        var sessionId = ctx.Request.Query["sessionId"].ToString();
        var fileId = ctx.Request.Query["fileId"].ToString();
        var token = ctx.Request.Query["token"].ToString();
        long.TryParse(ctx.Request.Query["offset"].ToString(), out var offset);
        var chunkHashHeader = ctx.Request.Query["sha256"].ToString();

        if (!_incomingSessions.TryGetValue(sessionId, out var session))
            return Results.StatusCode(StatusCodes.Status403Forbidden);
        if (!session.Tokens.TryGetValue(fileId, out var expected) || expected != token)
            return Results.StatusCode(StatusCodes.Status403Forbidden);
        if (!session.Files.TryGetValue(fileId, out var item))
            return Results.NotFound();
        if (session.Cancelled) return Results.StatusCode(499);

        if (offset < 0) return Results.BadRequest();
        if (item.Size > 0 && ctx.Request.ContentLength is long cl && offset + cl > item.Size)
            return Results.BadRequest();

        var destFolder = _store.ResolveReceiveFolder(item.FileName);
        var partPath = session.PartPaths.GetOrAdd(fileId, _ =>
        {
            var safe = Regex.Replace($"{sessionId}-{fileId}", "[^a-zA-Z0-9_-]", "_");
            var candidate = Path.Combine(destFolder, $".parachute-{safe}.part");
            return IsPathInsideFolder(candidate, destFolder) ? candidate : Path.Combine(destFolder, $".parachute-{Guid.NewGuid():N}.part");
        });

        if (!IsPathInsideFolder(partPath, destFolder))
            return Results.StatusCode(StatusCodes.Status403Forbidden);

        var fileProg = _activeTransfer?.Files.FirstOrDefault(f => f.Id == fileId);
        if (fileProg != null) fileProg.Status = "active";

        var sw = Stopwatch.StartNew();
        long chunkWritten = 0;

        try
        {
            if (!string.IsNullOrEmpty(chunkHashHeader))
            {
                using var ms = new MemoryStream();
                await ctx.Request.Body.CopyToAsync(ms, ctx.RequestAborted);
                var bytes = ms.ToArray();
                if (item.Size > 0 && offset + bytes.Length > item.Size)
                    return Results.BadRequest();

                var actualHash = Convert.ToHexString(SHA256.HashData(bytes));
                if (!string.Equals(actualHash, chunkHashHeader, StringComparison.OrdinalIgnoreCase))
                {
                    return Results.StatusCode(StatusCodes.Status422UnprocessableEntity);
                }
                await using var fs = new FileStream(partPath, offset == 0 ? FileMode.Create : FileMode.OpenOrCreate, FileAccess.Write, FileShare.None, StreamBufferBytes, true);
                fs.Seek(offset, SeekOrigin.Begin);
                await fs.WriteAsync(bytes, ctx.RequestAborted);
                chunkWritten = bytes.Length;
                if (fileProg != null)
                {
                    fileProg.Transferred = Math.Max(fileProg.Transferred, offset + chunkWritten);
                    fileProg.VerifiedChunks++;
                }
            }
            else
            {
                await using var fs = new FileStream(partPath, offset == 0 ? FileMode.Create : FileMode.OpenOrCreate, FileAccess.Write, FileShare.None, StreamBufferBytes, true);
                fs.Seek(offset, SeekOrigin.Begin);
                var buf = new byte[StreamBufferBytes];
                int read;
                while ((read = await ctx.Request.Body.ReadAsync(buf, ctx.RequestAborted)) > 0)
                {
                    if (session.Cancelled)
                    {
                        TryDeleteFile(partPath);
                        return Results.StatusCode(499);
                    }
                    if (item.Size > 0 && offset + chunkWritten + read > item.Size)
                    {
                        TryDeleteFile(partPath);
                        return Results.BadRequest();
                    }
                    await fs.WriteAsync(buf.AsMemory(0, read), ctx.RequestAborted);
                    chunkWritten += read;
                    if (fileProg != null) fileProg.Transferred = offset + chunkWritten;
                }
            }

            // Track contiguous max end offset so chunk retries never double-count progress
            var newEnd = offset + chunkWritten;
            var prevEnd = session.FileMaxEnd.GetOrAdd(fileId, 0);
            if (newEnd > prevEnd)
            {
                session.FileMaxEnd[fileId] = newEnd;
                Interlocked.Add(ref session.BytesReceived, newEnd - prevEnd);
            }

            bool isFinalChunk = string.IsNullOrEmpty(chunkHashHeader) || (session.FileMaxEnd.GetValueOrDefault(fileId) >= item.Size);
            if (isFinalChunk)
            {
                var targetPath = GetUniquePath(destFolder, item.FileName);
                if (!IsPathInsideFolder(targetPath, destFolder))
                {
                    TryDeleteFile(partPath);
                    return Results.StatusCode(StatusCodes.Status403Forbidden);
                }
                if (File.Exists(partPath))
                {
                    File.Move(partPath, targetPath);
                    session.PartPaths.TryRemove(fileId, out _);
                }
                if (item.LastModifiedMs is long modMs && modMs > 315_532_800_000L && modMs < DateTimeOffset.UtcNow.AddDays(2).ToUnixTimeMilliseconds())
                {
                    try { File.SetLastWriteTimeUtc(targetPath, DateTimeOffset.FromUnixTimeMilliseconds(modMs).UtcDateTime); } catch { }
                }

                if (fileProg != null)
                {
                    fileProg.Transferred = item.Size;
                    fileProg.Status = "done";
                }
                int itemIndex;
                lock (session.CompletedFiles)
                {
                    session.CompletedFiles.Add(fileId);
                    itemIndex = session.CompletedFiles.Count;
                }

                string? textPreview = item.Preview;
                if (item.IsText && string.IsNullOrEmpty(textPreview) && item.Size < 65536 && File.Exists(targetPath))
                {
                    try { textPreview = await File.ReadAllTextAsync(targetPath); } catch { }
                }

                // Record each received item separately with its exact saved path and sort category
                var batchTotal = session.Files.Count;
                _store.AddHistory(new HistoryEntry
                {
                    Id = $"{session.SessionId}-{item.Id}",
                    Direction = "receive",
                    PeerAlias = session.Peer.Alias,
                    PeerAvatar = session.Peer.Avatar,
                    PeerIp = session.Peer.Ip,
                    FileNames = [item.FileName],
                    TotalBytes = item.Size > 0 ? item.Size : newEnd,
                    Status = "done",
                    Timestamp = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
                    SavedPath = targetPath,
                    SavedFolder = destFolder,
                    Category = _store.ResolveSortCategory(item.FileName),
                    FileType = item.FileType,
                    BatchLabel = batchTotal > 1 ? $"{itemIndex} of {batchTotal}" : null,
                    TextPreview = _store.Settings.SaveTextToHistory ? textPreview : null,
                });

                if (itemIndex == session.Files.Count)
                {
                    if (_activeTransfer != null)
                    {
                        _activeTransfer.TransferredBytes = Interlocked.Read(ref session.BytesReceived);
                        _activeTransfer.Status = "done";
                    }
                    _incomingSessions.TryRemove(sessionId, out _);
                    Notify?.Invoke($"Saved {session.Files.Count} item(s) from {session.Peer.Alias}");
                }
                RaiseChanged();
            }
            else if (_activeTransfer != null)
            {
                _activeTransfer.TransferredBytes = Interlocked.Read(ref session.BytesReceived);
                _activeTransfer.SpeedBytesPerSec = sw.Elapsed.TotalSeconds > 0 ? chunkWritten / sw.Elapsed.TotalSeconds : 0;
                var nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                if (nowMs - Interlocked.Read(ref session.LastProgressMs) >= 150)
                {
                    Interlocked.Exchange(ref session.LastProgressMs, nowMs);
                    RaiseChanged();
                }
            }

            return Results.Ok();
        }
        catch (Exception ex)
        {
            TryDeleteFile(partPath);
            if (fileProg != null) { fileProg.Status = "failed"; fileProg.Error = ex.Message; }
            if (_activeTransfer != null) { _activeTransfer.Status = "error"; _activeTransfer.Error = ex.Message; }
            RaiseChanged();
            return Results.Problem(ex.Message);
        }
    }

    private IResult HandleCancelAsync(HttpContext ctx)
    {
        var sessionId = ctx.Request.Query["sessionId"].ToString();
        if (_incomingSessions.TryRemove(sessionId, out var session))
        {
            session.Cancelled = true;
            session.Decision.TrySetResult((false, "cancel"));
            foreach (var p in session.PartPaths.Values) TryDeleteFile(p);
            session.PartPaths.Clear();
            if (_activeTransfer != null && _activeTransfer.SessionId == sessionId)
                _activeTransfer.Status = "cancelled";
            RaiseChanged();
        }
        return Results.Ok();
    }

    private IResult HandlePrepareDownloadAsync(HttpContext ctx)
    {
        var token = ctx.Request.Query["token"].ToString();
        if (!IsValidQrToken(token))
            return Results.StatusCode(StatusCodes.Status410Gone);

        List<StagedItem> snapshot;
        lock (_stagedLock) snapshot = _staged.ToList();

        var fileMap = new Dictionary<string, object>();
        foreach (var item in snapshot)
        {
            fileMap[item.Id] = new
            {
                id = item.Id,
                fileName = item.FileName,
                size = item.Size,
                fileType = item.FileType,
                preview = item.IsText ? item.Preview : null,
            };
        }
        return Results.Json(new { info = BuildRegisterPayload(false), sessionId = token, files = fileMap });
    }

    private IResult HandleDownloadAsync(HttpContext ctx)
    {
        var token = ctx.Request.Query["token"].ToString();
        if (!IsValidQrToken(token))
            return Results.StatusCode(StatusCodes.Status410Gone);

        var fileId = ctx.Request.Query["fileId"].ToString();
        StagedItem? item;
        lock (_stagedLock) item = _staged.FirstOrDefault(s => s.Id == fileId);
        if (item == null) return Results.NotFound();

        if (item.IsText)
        {
            return Results.File(Encoding.UTF8.GetBytes(item.Preview ?? ""), "text/plain; charset=utf-8", item.FileName);
        }
        if (string.IsNullOrEmpty(item.LocalPath) || !File.Exists(item.LocalPath))
            return Results.NotFound();

        return Results.File(item.LocalPath, item.FileType, item.FileName, enableRangeProcessing: true);
    }

    private string BuildQrDropHtml(string token)
    {
        List<StagedItem> snapshot;
        lock (_stagedLock) snapshot = _staged.ToList();

        var rows = new StringBuilder();
        foreach (var item in snapshot)
        {
            var safeName = WebUtility.HtmlEncode(item.FileName);
            var url = $"/api/parachute/v2/download?token={Uri.EscapeDataString(token)}&fileId={Uri.EscapeDataString(item.Id)}";
            rows.Append($"<div class='row'><div><strong>{safeName}</strong><div class='meta'>{FormatBytes(item.Size)}</div></div><a class='btn' href='{url}'>Download</a></div>");
        }
        if (snapshot.Count == 0)
            rows.Append("<div class='meta'>No items queued right now. Add files in Parachute and scan the latest code.</div>");

        return $$"""
        <!doctype html>
        <html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
        <title>Parachute QR Drop</title>
        <style>
          body{margin:0;padding:24px;font-family:"Segoe UI",system-ui,sans-serif;background:linear-gradient(145deg,#faf8ff,#ede9fe);color:#1f1137;min-height:100vh}
          .wrap{max-width:580px;margin:0 auto;background:#ffffff;border:1px solid rgba(109,40,217,.22);border-radius:20px;padding:24px;box-shadow:0 12px 30px rgba(76,29,149,.10)}
          h1{margin:0 0 4px;font-size:22px;color:#3b0764}.meta{font-size:12px;color:#675888;margin-top:2px}
          .row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px;border-radius:12px;background:#f5f0ff;margin-top:10px}
          .btn{padding:8px 14px;border-radius:10px;background:linear-gradient(135deg,#5b21b6,#9333ea);color:#fff;text-decoration:none;font-weight:700;font-size:13px;white-space:nowrap}
        </style></head>
        <body><div class="wrap">
          <h1>Parachute QR Drop</h1>
          <div class="meta">From {{WebUtility.HtmlEncode(_store.Settings.Alias)}} | Temporary code verified</div>
          {{rows}}
        </div></body></html>
        """;
    }

    private static string BuildExpiredHtml() => """
        <!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
        <title>Code Expired</title>
        <style>body{margin:0;padding:40px 20px;font-family:"Segoe UI",system-ui,sans-serif;background:#faf8ff;color:#1f1137;text-align:center}
        .box{max-width:420px;margin:0 auto;background:#fff;border:1px solid rgba(109,40,217,.22);border-radius:18px;padding:26px}</style></head>
        <body><div class="box"><h2>This QR code has expired</h2><p>Codes rotate every 60 seconds for privacy. Scan the new code shown inside Parachute.</p></div></body></html>
        """;

    private void StartMulticastListener(CancellationToken ct)
    {
        try
        {
            var groupAddr = IPAddress.Parse(_store.Settings.MulticastAddress);
            var udp = new UdpClient();
            udp.Client.SetSocketOption(SocketOptionLevel.Socket, SocketOptionName.ReuseAddress, true);
            udp.Client.Bind(new IPEndPoint(IPAddress.Any, _store.Settings.Port));

            var joinedAny = false;
            foreach (var ipStr in GetAllLocalIps())
            {
                if (!IPAddress.TryParse(ipStr, out var localAddr) || IPAddress.IsLoopback(localAddr)) continue;
                try
                {
                    udp.JoinMulticastGroup(groupAddr, localAddr);
                    joinedAny = true;
                }
                catch { }
            }
            if (!joinedAny)
            {
                try { udp.JoinMulticastGroup(groupAddr); } catch { }
            }
            _udp = udp;

            _ = Task.Run(async () =>
            {
                while (!ct.IsCancellationRequested)
                {
                    try
                    {
                        var result = await udp.ReceiveAsync(ct);
                        var node = JsonNode.Parse(Encoding.UTF8.GetString(result.Buffer));
                        if (node is null) continue;
                        var senderIp = result.RemoteEndPoint.Address.MapToIPv4().ToString();
                        var peer = UpsertPeerFromJson(node, senderIp);
                        if (peer != null && (node["announce"]?.GetValue<bool>() ?? false))
                            _ = ReplyRegisterAsync(peer);
                    }
                    catch (OperationCanceledException) { break; }
                    catch { }
                }
            }, ct);
        }
        catch { }
    }

    private async Task ReplyRegisterAsync(PeerDevice peer)
    {
        try
        {
            var url = $"{peer.Protocol}://{peer.Ip}:{peer.Port}/api/parachute/v2/register";
            var content = new StringContent(JsonSerializer.Serialize(BuildRegisterPayload(false)), Encoding.UTF8, "application/json");
            await _http.PostAsync(url, content);
        }
        catch { }
    }

    private async Task SendMulticastBurstAsync(int bursts)
    {
        try
        {
            var payload = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(BuildRegisterPayload(true)));
            var group = new IPEndPoint(IPAddress.Parse(_store.Settings.MulticastAddress), _store.Settings.Port);
            var localIps = GetAllLocalIps()
                .Select(s => IPAddress.TryParse(s, out var a) ? a : null)
                .Where(a => a != null && !IPAddress.IsLoopback(a))
                .Cast<IPAddress>()
                .ToList();

            for (int i = 0; i < bursts; i++)
            {
                if (localIps.Count == 0)
                {
                    try
                    {
                        using var sender = new UdpClient();
                        await sender.SendAsync(payload, payload.Length, group);
                    }
                    catch { }
                }
                else
                {
                    // Send on every active physical IPv4 interface so WSL/Docker/VPN adapters never block Radar discovery
                    foreach (var ip in localIps)
                    {
                        try
                        {
                            using var sender = new UdpClient(new IPEndPoint(ip, 0));
                            sender.Client.SetSocketOption(SocketOptionLevel.IP, SocketOptionName.MulticastTimeToLive, 4);
                            await sender.SendAsync(payload, payload.Length, group);
                        }
                        catch { }
                    }
                }
                if (i + 1 < bursts) await Task.Delay(70);
            }
        }
        catch { }
    }

    private static async Task<bool> IsTcpPortOpenAsync(string ip, int port, int timeoutMs)
    {
        try
        {
            using var tcp = new TcpClient();
            using var cts = new CancellationTokenSource(timeoutMs);
            await tcp.ConnectAsync(ip, port, cts.Token);
            return tcp.Connected;
        }
        catch { return false; }
    }

    public async Task ScanNetworkAsync()
    {
        if (_scanning) return;
        _scanning = true;
        RaiseChanged();

        try
        {
            // Fast 3-burst multicast finds nearby Parachute devices in ~100-300ms
            await SendMulticastBurstAsync(3);

            foreach (var fav in _store.Favorites.ToList())
                _ = ProbePeerAsync(fav.Ip, fav.Port, fav.Protocol, 900);

            // Ultra-fast TCP pre-check sweep across /24 (64 concurrent, 220ms timeout -> ~1.1s total)
            var localIp = GetPrimaryLocalIp();
            var parts = localIp.Split('.');
            if (parts.Length == 4 && localIp != "127.0.0.1")
            {
                var prefix = $"{parts[0]}.{parts[1]}.{parts[2]}";
                using var sem = new SemaphoreSlim(64);
                var tasks = new List<Task>();
                for (int last = 1; last <= 254; last++)
                {
                    var candidate = $"{prefix}.{last}";
                    if (candidate == localIp) continue;
                    tasks.Add(Task.Run(async () =>
                    {
                        await sem.WaitAsync();
                        try
                        {
                            if (await IsTcpPortOpenAsync(candidate, _store.Settings.Port, 220))
                            {
                                await ProbePeerAsync(candidate, _store.Settings.Port, _store.Settings.Protocol, 900);
                            }
                        }
                        finally { sem.Release(); }
                    }));
                }
                await Task.WhenAll(tasks);
            }
        }
        finally
        {
            _scanning = false;
            RaiseChanged();
        }
    }

    public async Task ProbePeerAsync(string ip, int port, string protocol, int timeoutMs = 1800)
    {
        using var cts = new CancellationTokenSource(timeoutMs);
        string[] protos = protocol == "https" ? ["https", "http"] : ["http", "https"];
        foreach (var proto in protos)
        {
            try
            {
                var url = $"{proto}://{ip}:{port}/api/parachute/v2/register";
                var content = new StringContent(JsonSerializer.Serialize(BuildRegisterPayload(false)), Encoding.UTF8, "application/json");
                var resp = await _http.PostAsync(url, content, cts.Token);
                if (!resp.IsSuccessStatusCode) continue;
                var node = JsonNode.Parse(await resp.Content.ReadAsStringAsync(cts.Token));
                if (node != null)
                {
                    UpsertPeerFromJson(node, ip);
                    return;
                }
            }
            catch { }
        }
    }

    public async Task ConnectByQrAsync(string rawInput)
    {
        try
        {
            if (Uri.TryCreate(rawInput.Trim(), UriKind.Absolute, out var uri))
            {
                var port = uri.Port > 0 ? uri.Port : _store.Settings.Port;
                var proto = uri.Scheme == "https" ? "https" : "http";
                await ProbePeerAsync(uri.Host, port, proto);
                Notify?.Invoke($"Connected to {uri.Host}");
            }
        }
        catch { }
    }

    public async Task PushClipboardToFavoritesAsync(string text)
    {
        if (!_store.Settings.ClipboardAutoSync || string.IsNullOrWhiteSpace(text)) return;
        foreach (var fav in _store.Favorites.ToList())
        {
            try
            {
                var url = $"{fav.Protocol}://{fav.Ip}:{fav.Port}/api/parachute/v2/clipboard";
                var json = JsonSerializer.Serialize(new { alias = _store.Settings.Alias, text });
                await _http.PostAsync(url, new StringContent(json, Encoding.UTF8, "application/json"));
            }
            catch { }
        }
    }

    private PeerDevice? UpsertPeerFromJson(JsonNode node, string ip)
    {
        var fp = node["fingerprint"]?.GetValue<string>() ?? "";
        if (!string.IsNullOrEmpty(fp) && fp == Fingerprint) return null;
        if (string.IsNullOrWhiteSpace(ip)) return null;

        var port = node["port"]?.GetValue<int>() ?? 53317;
        var id = string.IsNullOrEmpty(fp) ? $"{ip}:{port}" : fp;
        var isFav = _store.Favorites.Any(f =>
            (!string.IsNullOrEmpty(fp) && f.Fingerprint == fp) || (f.Ip == ip && f.Port == port));

        var peer = new PeerDevice
        {
            Id = id,
            Alias = node["alias"]?.GetValue<string>() ?? ip,
            Avatar = node["avatar"]?.GetValue<string>() ?? "boy_01.png",
            Version = node["version"]?.GetValue<string>() ?? "2.0",
            DeviceModel = node["deviceModel"]?.GetValue<string>() ?? "",
            DeviceType = node["deviceType"]?.GetValue<string>() ?? "desktop",
            Fingerprint = fp,
            Ip = ip,
            Port = port,
            Protocol = node["protocol"]?.GetValue<string>() ?? "https",
            Download = node["download"]?.GetValue<bool>() ?? false,
            LastSeen = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
            Favorite = isFav,
            DirectHotspot = IsHotspotIp(ip),
        };
        _peers[id] = peer;
        RaiseChanged();
        return peer;
    }

    public async Task SendStagedToPeerAsync(string ip, int port, string protocol)
    {
        List<StagedItem> items;
        lock (_stagedLock) items = _staged.ToList();
        if (items.Count == 0) { Notify?.Invoke("Add files or text first"); return; }

        _lastSendTargetIp = ip;
        _lastSendTargetPort = port;
        _lastSendTargetProto = protocol;
        _paused = false;

        var peer = _peers.Values.FirstOrDefault(p => p.Ip == ip && p.Port == port)
            ?? new PeerDevice { Alias = ip, Ip = ip, Port = port, Protocol = protocol };

        _sendCts?.Cancel();
        _sendCts = new CancellationTokenSource();
        var ct = _sendCts.Token;

        var totalBytes = items.Sum(i => i.Size);
        _activeTransfer = new ActiveTransferDto
        {
            SessionId = Guid.NewGuid().ToString(),
            Direction = "send",
            PeerAlias = peer.Alias,
            PeerAvatar = peer.Avatar,
            PeerIp = peer.Ip,
            Status = "waiting",
            TotalBytes = totalBytes,
            TransferredBytes = 0,
            Resumable = true,
            Files = items.Select(i => new TransferFileProgressDto
            {
                Id = i.Id,
                FileName = i.FileName,
                Size = i.Size,
                Status = "pending",
                TotalChunks = Math.Max(1, (int)Math.Ceiling((double)Math.Max(1, i.Size) / ChunkBytes)),
            }).ToList(),
        };
        RaiseChanged();

        try
        {
            var filesPayload = new Dictionary<string, object>();
            foreach (var item in items)
            {
                filesPayload[item.Id] = new
                {
                    id = item.Id,
                    fileName = item.FileName,
                    size = item.Size,
                    fileType = item.FileType,
                    preview = item.IsText ? item.Preview : null,
                    thumbDataUrl = item.ThumbDataUrl,
                    pageCount = item.PageCount,
                    lastModifiedMs = item.LastModifiedMs,
                };
            }

            var reqBody = JsonSerializer.Serialize(new
            {
                info = BuildRegisterPayload(false),
                files = filesPayload,
            });

            var prepareUrl = $"{peer.Protocol}://{peer.Ip}:{peer.Port}/api/parachute/v2/prepare-upload";
            var prepareResp = await _http.PostAsync(prepareUrl, new StringContent(reqBody, Encoding.UTF8, "application/json"), ct);

            if (prepareResp.StatusCode is HttpStatusCode.Forbidden or HttpStatusCode.Unauthorized)
            {
                _activeTransfer.Status = "declined";
                RaiseChanged();
                return;
            }
            prepareResp.EnsureSuccessStatusCode();

            var respJson = JsonNode.Parse(await prepareResp.Content.ReadAsStringAsync(ct));
            var remoteSessionId = respJson?["sessionId"]?.GetValue<string>() ?? "";
            var tokenMap = respJson?["files"]?.AsObject();
            if (string.IsNullOrEmpty(remoteSessionId) || tokenMap is null)
                throw new InvalidOperationException("Receiver returned an invalid session.");

            _activeTransfer.SessionId = remoteSessionId;
            _activeTransfer.Status = "active";
            RaiseChanged();

            var sw = Stopwatch.StartNew();
            long sentTotal = 0;

            foreach (var item in items)
            {
                var token = tokenMap[item.Id]?.GetValue<string>();
                if (string.IsNullOrEmpty(token)) continue;
                var fileProg = _activeTransfer.Files.FirstOrDefault(f => f.Id == item.Id);
                if (fileProg != null) fileProg.Status = "active";
                RaiseChanged();

                if (item.IsText)
                {
                    var bytes = Encoding.UTF8.GetBytes(item.Preview ?? "");
                    var hash = Convert.ToHexString(SHA256.HashData(bytes));
                    var url = $"{peer.Protocol}://{peer.Ip}:{peer.Port}/api/parachute/v2/upload?sessionId={Uri.EscapeDataString(remoteSessionId)}&fileId={Uri.EscapeDataString(item.Id)}&token={Uri.EscapeDataString(token)}&offset=0&sha256={hash}";
                    var content = new ByteArrayContent(bytes);
                    content.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue(item.FileType);
                    var r = await _http.PostAsync(url, content, ct);
                    r.EnsureSuccessStatusCode();
                    sentTotal += bytes.Length;
                    if (fileProg != null) { fileProg.Transferred = bytes.Length; fileProg.VerifiedChunks = 1; fileProg.Status = "done"; }
                }
                else
                {
                    await using var fs = new FileStream(item.LocalPath!, FileMode.Open, FileAccess.Read, FileShare.Read);
                    long offset = 0;
                    var chunkBuf = new byte[ChunkBytes];
                    while (offset < fs.Length || fs.Length == 0)
                    {
                        while (_paused && !ct.IsCancellationRequested)
                        {
                            _activeTransfer.Status = "paused";
                            if (fileProg != null) fileProg.Status = "paused";
                            RaiseChanged();
                            await Task.Delay(250, ct);
                        }
                        if (_activeTransfer.Status == "paused")
                        {
                            _activeTransfer.Status = "active";
                            if (fileProg != null) fileProg.Status = "active";
                            RaiseChanged();
                        }

                        var read = await fs.ReadAsync(chunkBuf, ct);
                        if (read == 0 && offset > 0) break;
                        var chunkData = read == chunkBuf.Length ? chunkBuf : chunkBuf[..read];
                        var hash = Convert.ToHexString(SHA256.HashData(chunkData));

                        var url = $"{peer.Protocol}://{peer.Ip}:{peer.Port}/api/parachute/v2/upload?sessionId={Uri.EscapeDataString(remoteSessionId)}&fileId={Uri.EscapeDataString(item.Id)}&token={Uri.EscapeDataString(token)}&offset={offset}&sha256={hash}";
                        var content = new ByteArrayContent(chunkData);
                        content.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue(item.FileType);
                        var r = await _http.PostAsync(url, content, ct);
                        r.EnsureSuccessStatusCode();

                        offset += read;
                        sentTotal += read;
                        if (fileProg != null)
                        {
                            fileProg.Transferred = offset;
                            fileProg.VerifiedChunks++;
                        }
                        _activeTransfer.TransferredBytes = sentTotal;
                        _activeTransfer.SpeedBytesPerSec = sw.Elapsed.TotalSeconds > 0 ? sentTotal / sw.Elapsed.TotalSeconds : 0;
                        RaiseChanged();
                        if (fs.Length == 0) break;
                    }
                    if (fileProg != null) fileProg.Status = "done";
                }
                RaiseChanged();
            }

            _activeTransfer.Status = "done";
            // Record each sent item individually with its original location and batch label
            for (int idx = 0; idx < items.Count; idx++)
            {
                var sentItem = items[idx];
                _store.AddHistory(new HistoryEntry
                {
                    Id = $"{remoteSessionId}-{sentItem.Id}",
                    Direction = "send",
                    PeerAlias = peer.Alias,
                    PeerAvatar = peer.Avatar,
                    PeerIp = peer.Ip,
                    FileNames = [sentItem.FileName],
                    TotalBytes = sentItem.Size,
                    Status = "done",
                    Timestamp = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
                    SavedPath = sentItem.LocalPath,
                    SavedFolder = !string.IsNullOrEmpty(sentItem.LocalPath) ? Path.GetDirectoryName(sentItem.LocalPath) : null,
                    FileType = sentItem.FileType,
                    BatchLabel = items.Count > 1 ? $"{idx + 1} of {items.Count}" : null,
                    TextPreview = sentItem.IsText ? sentItem.Preview : null,
                });
            }
            Notify?.Invoke($"Sent {items.Count} item(s) to {peer.Alias}");
            RaiseChanged();
        }
        catch (OperationCanceledException)
        {
            if (_activeTransfer != null) _activeTransfer.Status = "cancelled";
            RaiseChanged();
        }
        catch (Exception ex)
        {
            if (_activeTransfer != null)
            {
                _activeTransfer.Status = "error";
                _activeTransfer.Error = ex.Message;
            }
            RaiseChanged();
        }
    }

    public void PauseTransfer()
    {
        _paused = true;
        if (_activeTransfer != null) _activeTransfer.Status = "paused";
        RaiseChanged();
    }

    public void ResumeTransfer()
    {
        _paused = false;
        if (_activeTransfer != null) _activeTransfer.Status = "active";
        RaiseChanged();
    }

    public void CancelTransfer(string sessionId)
    {
        _paused = false;
        _sendCts?.Cancel();
        if (_incomingSessions.TryRemove(sessionId, out var session))
        {
            session.Cancelled = true;
            session.Decision.TrySetResult((false, "cancel"));
            foreach (var p in session.PartPaths.Values) TryDeleteFile(p);
            session.PartPaths.Clear();
        }
        if (_activeTransfer != null) _activeTransfer.Status = "cancelled";
        RaiseChanged();
    }

    public void DismissTransfer()
    {
        _activeTransfer = null;
        RaiseChanged();
    }

    public void AddFilePaths(IEnumerable<string> paths)
    {
        lock (_stagedLock)
        {
            foreach (var raw in paths)
            {
                if (File.Exists(raw))
                {
                    AddSingleFileLocked(new FileInfo(raw));
                }
                else if (Directory.Exists(raw))
                {
                    foreach (var file in Directory.EnumerateFiles(raw, "*", SearchOption.AllDirectories))
                    {
                        AddSingleFileLocked(new FileInfo(file));
                    }
                }
            }
        }
        RaiseChanged();
    }

    private void AddSingleFileLocked(FileInfo fi)
    {
        var mime = GuessMime(fi.Extension);
        _staged.Add(new StagedItem
        {
            Id = Guid.NewGuid().ToString("N")[..12],
            FileName = fi.Name,
            Size = fi.Length,
            FileType = mime,
            IsText = false,
            ThumbDataUrl = mime.StartsWith("image/") ? BuildThumbnailDataUrl(fi.FullName) : null,
            PageCount = mime == "application/pdf" ? CountPdfPages(fi.FullName) : null,
            LastModifiedMs = new DateTimeOffset(fi.LastWriteTimeUtc).ToUnixTimeMilliseconds(),
            LocalPath = fi.FullName,
        });
    }

    public void QueueLatestScreenshot()
    {
        var folders = new[]
        {
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyPictures), "Screenshots"),
            Environment.GetFolderPath(Environment.SpecialFolder.MyPictures),
        };
        FileInfo? newest = null;
        foreach (var dir in folders)
        {
            if (!Directory.Exists(dir)) continue;
            var candidate = Directory.EnumerateFiles(dir, "*.png")
                .Concat(Directory.EnumerateFiles(dir, "*.jpg"))
                .Select(p => new FileInfo(p))
                .OrderByDescending(f => f.LastWriteTimeUtc)
                .FirstOrDefault();
            if (candidate != null && (newest == null || candidate.LastWriteTimeUtc > newest.LastWriteTimeUtc))
                newest = candidate;
        }
        if (newest != null)
        {
            AddFilePaths([newest.FullName]);
            Notify?.Invoke($"Queued screenshot: {newest.Name}");
        }
        else
        {
            Notify?.Invoke("No screenshot found in Pictures\\Screenshots");
        }
    }

    public void AddText(string text)
    {
        if (string.IsNullOrWhiteSpace(text)) return;
        lock (_stagedLock)
        {
            _staged.Add(new StagedItem
            {
                Id = Guid.NewGuid().ToString("N")[..12],
                FileName = $"Message-{_staged.Count + 1}.txt",
                Size = Encoding.UTF8.GetByteCount(text),
                FileType = "text/plain",
                IsText = true,
                Preview = text,
            });
        }
        RaiseChanged();
    }

    public void RemoveStaged(string id)
    {
        lock (_stagedLock) _staged.RemoveAll(s => s.Id == id);
        RaiseChanged();
    }

    public void ClearStaged()
    {
        lock (_stagedLock) _staged.Clear();
        RaiseChanged();
    }

    public void ToggleFavorite(PeerDevice peer)
    {
        var existing = _store.Favorites.FirstOrDefault(f =>
            (!string.IsNullOrEmpty(peer.Fingerprint) && f.Fingerprint == peer.Fingerprint) ||
            (f.Ip == peer.Ip && f.Port == peer.Port));
        if (existing != null)
        {
            _store.Favorites.Remove(existing);
            peer.Favorite = false;
        }
        else
        {
            _store.Favorites.Add(new FavoriteDevice
            {
                Id = peer.Id,
                Alias = peer.Alias,
                Avatar = peer.Avatar,
                Ip = peer.Ip,
                Port = peer.Port,
                Protocol = peer.Protocol,
                DeviceType = peer.DeviceType,
                DeviceModel = peer.DeviceModel,
                Fingerprint = peer.Fingerprint,
            });
            peer.Favorite = true;
        }
        _store.SaveFavorites();
        foreach (var p in _peers.Values)
        {
            p.Favorite = _store.Favorites.Any(f =>
                (!string.IsNullOrEmpty(p.Fingerprint) && f.Fingerprint == p.Fingerprint) ||
                (f.Ip == p.Ip && f.Port == p.Port));
        }
        RaiseChanged();
    }

    public void RemoveFavorite(string id)
    {
        _store.Favorites.RemoveAll(f => f.Id == id);
        _store.SaveFavorites();
        foreach (var p in _peers.Values)
            p.Favorite = _store.Favorites.Any(f => f.Id == p.Id || (f.Ip == p.Ip && f.Port == p.Port));
        RaiseChanged();
    }

    public AppSnapshot BuildSnapshot()
    {
        List<StagedItem> stagedCopy;
        lock (_stagedLock) stagedCopy = _staged.ToList();
        var primaryIp = GetPrimaryLocalIp();
        var version = typeof(ProtocolEngine).Assembly.GetName().Version?.ToString(3) ?? "1.0.0";
        var now = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        var hotspot = IsHotspotIp(primaryIp);

        return new AppSnapshot
        {
            Version = version,
            Platform = "windows",
            PortableMode = _store.PortableMode,
            LocalIp = primaryIp,
            AllIps = GetAllLocalIps(),
            Fingerprint = Fingerprint,
            ServerRunning = _serverRunning,
            ServerError = _serverError,
            Scanning = _scanning,
            Settings = _store.Settings,
            Peers = _peers.Values.OrderByDescending(p => p.Favorite).ThenBy(p => p.Alias).ToList(),
            Favorites = _store.Favorites.ToList(),
            Staged = stagedCopy,
            History = _store.History.ToList(),
            Incoming = _pendingIncoming == null ? null : new IncomingRequestDto
            {
                SessionId = _pendingIncoming.SessionId,
                Peer = _pendingIncoming.Peer,
                Files = _pendingIncoming.Files.Values.ToList(),
                TotalSize = _pendingIncoming.TotalBytes,
                RequiresPin = !string.IsNullOrEmpty(_pendingIncoming.Pin),
                ReceivedAt = now,
            },
            ActiveTransfer = _activeTransfer,
            QrShare = new QrShareDto
            {
                Enabled = _store.Settings.WebShareEnabled,
                Token = _qrToken,
                Url = $"{_store.Settings.Protocol}://{primaryIp}:{_store.Settings.Port}/q/{_qrToken}",
                ExpiresAt = _qrExpiresAt,
                SecondsLeft = Math.Max(0, (int)Math.Ceiling((_qrExpiresAt - now) / 1000.0)),
                PinRequired = _store.Settings.RequirePin && !string.IsNullOrEmpty(_store.Settings.PinCode),
                FileCount = stagedCopy.Count,
            },
            DirectLink = new DirectLinkDto
            {
                HotspotDetected = hotspot,
                ModeLabel = hotspot ? "Direct Hotspot" : "Local Wi-Fi",
                LocalIp = primaryIp,
                Hint = hotspot
                    ? "Router-free hotspot link detected. Nearby devices connect directly."
                    : "No router? Turn on Windows Mobile Hotspot or phone hotspot and connect the other device.",
            },
        };
    }

    private void RaiseChanged() => StateChanged?.Invoke();

    private static bool IsHotspotIp(string ip) =>
        ip.StartsWith("192.168.137.") || ip.StartsWith("192.168.43.") || ip.StartsWith("192.168.49.");

    public static List<string> GetAllLocalIps()
    {
        var list = new List<string>();
        try
        {
            foreach (var ni in NetworkInterface.GetAllNetworkInterfaces())
            {
                if (ni.OperationalStatus != OperationalStatus.Up) continue;
                if (ni.NetworkInterfaceType is NetworkInterfaceType.Loopback or NetworkInterfaceType.Tunnel) continue;
                foreach (var ua in ni.GetIPProperties().UnicastAddresses)
                {
                    if (ua.Address.AddressFamily == AddressFamily.InterNetwork && !IPAddress.IsLoopback(ua.Address))
                        list.Add(ua.Address.ToString());
                }
            }
        }
        catch { }
        if (list.Count == 0) list.Add("127.0.0.1");
        return list;
    }

    public static string GetPrimaryLocalIp()
    {
        var all = GetAllLocalIps();
        return all.FirstOrDefault(IsHotspotIp)
            ?? all.FirstOrDefault(ip => ip.StartsWith("192.168."))
            ?? all.FirstOrDefault(ip => ip.StartsWith("10."))
            ?? all.FirstOrDefault(ip => ip.StartsWith("172."))
            ?? all[0];
    }

    private static string? BuildThumbnailDataUrl(string path)
    {
        try
        {
            using var src = Image.FromFile(path);
            const int maxSide = 96;
            var scale = Math.Min((double)maxSide / src.Width, (double)maxSide / src.Height);
            var w = Math.Max(1, (int)(src.Width * scale));
            var h = Math.Max(1, (int)(src.Height * scale));
            using var thumb = new Bitmap(w, h);
            using var g = Graphics.FromImage(thumb);
            g.DrawImage(src, 0, 0, w, h);
            using var ms = new MemoryStream();
            thumb.Save(ms, ImageFormat.Jpeg);
            return "data:image/jpeg;base64," + Convert.ToBase64String(ms.ToArray());
        }
        catch { return null; }
    }

    private static int? CountPdfPages(string path)
    {
        try
        {
            var len = new FileInfo(path).Length;
            if (len > 16 * 1024 * 1024) return null;
            var text = Encoding.Latin1.GetString(File.ReadAllBytes(path));
            var matches = Regex.Matches(text, @"/Type\s*/Page\b(?!s)");
            return matches.Count > 0 ? matches.Count : null;
        }
        catch { return null; }
    }

    private static bool HasFreeSpaceForTransfer(string folder, long neededBytes)
    {
        if (neededBytes <= 0) return true;
        try
        {
            var root = Path.GetPathRoot(Path.GetFullPath(folder));
            if (string.IsNullOrEmpty(root)) return true;
            var di = new DriveInfo(root);
            return di.IsReady && di.AvailableFreeSpace >= neededBytes + FreeSpaceReserveBytes;
        }
        catch { return true; }
    }

    private static bool IsPathInsideFolder(string candidatePath, string folderPath)
    {
        try
        {
            var fullFolder = Path.GetFullPath(folderPath).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar) + Path.DirectorySeparatorChar;
            var fullCandidate = Path.GetFullPath(candidatePath);
            return fullCandidate.StartsWith(fullFolder, StringComparison.OrdinalIgnoreCase);
        }
        catch { return false; }
    }

    private static void TryDeleteFile(string path)
    {
        try { if (File.Exists(path)) File.Delete(path); } catch { }
    }

    private static string SanitizeFileName(string name)
    {
        var just = Path.GetFileName(name);
        foreach (var ch in Path.GetInvalidFileNameChars()) just = just.Replace(ch, '_');
        return string.IsNullOrWhiteSpace(just) ? "received-file" : just;
    }

    private static string GetUniquePath(string folder, string fileName)
    {
        var candidate = Path.Combine(folder, fileName);
        if (!File.Exists(candidate)) return candidate;
        var baseName = Path.GetFileNameWithoutExtension(fileName);
        var ext = Path.GetExtension(fileName);
        for (int i = 1; i < 9999; i++)
        {
            var next = Path.Combine(folder, $"{baseName} ({i}){ext}");
            if (!File.Exists(next)) return next;
        }
        return Path.Combine(folder, $"{baseName}-{Guid.NewGuid():N}{ext}");
    }

    private static string FormatBytes(long bytes)
    {
        string[] u = ["B", "KB", "MB", "GB"];
        double v = bytes;
        int i = 0;
        while (v >= 1024 && i < u.Length - 1) { v /= 1024; i++; }
        return $"{v:0.#} {u[i]}";
    }

    private static string GuessMime(string ext) => ext.ToLowerInvariant() switch
    {
        ".png" => "image/png",
        ".jpg" or ".jpeg" => "image/jpeg",
        ".gif" => "image/gif",
        ".webp" => "image/webp",
        ".bmp" => "image/bmp",
        ".mp4" => "video/mp4",
        ".mov" => "video/quicktime",
        ".mkv" => "video/x-matroska",
        ".mp3" => "audio/mpeg",
        ".wav" => "audio/wav",
        ".pdf" => "application/pdf",
        ".zip" => "application/zip",
        ".txt" or ".md" or ".log" => "text/plain",
        ".json" => "application/json",
        ".apk" => "application/vnd.android.package-archive",
        _ => "application/octet-stream",
    };

    public async ValueTask DisposeAsync()
    {
        await StopAsync();
        _http.Dispose();
        _cert.Dispose();
    }
}
