using System.Diagnostics;
using System.IO;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text.Json.Nodes;
using Microsoft.Win32;

namespace Parachute.Win;

public sealed class UpdateManager
{
    private const string ReleasesApi = "https://api.github.com/repos/codeandchaos-studio/Parachute/releases/latest";

    private readonly HttpClient _http;
    private readonly string _currentVersion;
    private string _downloadUrl = "";
    private string _checksumUrl = "";
    private string _assetFileName = "";
    private bool _applying;

    public UpdateStateDto State { get; } = new();
    public event Action? StateChanged;
    public event Action? UpdateAvailablePopup;

    public UpdateManager(string currentVersion)
    {
        _currentVersion = currentVersion;
        _http = new HttpClient { Timeout = TimeSpan.FromMinutes(10) };
        _http.DefaultRequestHeaders.UserAgent.ParseAdd($"Parachute/{currentVersion} (Windows)");
        _http.DefaultRequestHeaders.Accept.ParseAdd("application/vnd.github+json");
    }

    public async Task CheckAsync(bool manual)
    {
        if (State.Checking || State.Downloading) return;
        State.Checking = true;
        State.Error = null;
        if (manual) State.StatusMessage = "Checking GitHub Releases...";
        StateChanged?.Invoke();

        try
        {
            var resp = await _http.GetAsync(ReleasesApi);
            State.LastCheckedAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

            if (!resp.IsSuccessStatusCode)
            {
                // Stay silent on automatic checks if no release is published yet (404) or offline
                if (manual)
                {
                    State.StatusMessage = resp.StatusCode == System.Net.HttpStatusCode.NotFound
                        ? $"You are up to date (v{_currentVersion})"
                        : $"Could not check for updates (HTTP {(int)resp.StatusCode})";
                }
                return;
            }

            var root = JsonNode.Parse(await resp.Content.ReadAsStringAsync());
            var tag = root?["tag_name"]?.GetValue<string>()?.TrimStart('v', 'V') ?? "";
            var notes = root?["body"]?.GetValue<string>() ?? "";
            var assets = root?["assets"]?.AsArray();

            if (!IsNewerVersion(tag, _currentVersion) || assets is null)
            {
                State.Available = false;
                State.ShowPopup = false;
                State.LatestVersion = tag;
                State.StatusMessage = $"You are up to date (v{_currentVersion})";
                return;
            }

            string exeUrl = "";
            string exeName = "";
            long exeSize = 0;
            string sumUrl = "";

            foreach (var asset in assets)
            {
                var name = asset?["name"]?.GetValue<string>() ?? "";
                var url = asset?["browser_download_url"]?.GetValue<string>() ?? "";
                var size = asset?["size"]?.GetValue<long>() ?? 0;

                if (name.StartsWith("Parachute-Portable-", StringComparison.OrdinalIgnoreCase) && name.EndsWith(".exe", StringComparison.OrdinalIgnoreCase))
                {
                    exeUrl = url;
                    exeName = name;
                    exeSize = size;
                }
                else if (string.Equals(name, "SHA256SUMS.txt", StringComparison.OrdinalIgnoreCase))
                {
                    sumUrl = url;
                }
            }

            if (string.IsNullOrEmpty(exeUrl))
            {
                if (manual) State.StatusMessage = $"Version {tag} found, but no Windows binary is attached yet.";
                return;
            }

            _downloadUrl = exeUrl;
            _assetFileName = exeName;
            _checksumUrl = sumUrl;

            State.Available = true;
            State.LatestVersion = tag;
            State.ReleaseNotes = CleanNotes(notes);
            State.DownloadSizeBytes = exeSize;
            State.ShowPopup = true;
            State.StatusMessage = $"Version {tag} is ready to install.";
            UpdateAvailablePopup?.Invoke();
        }
        catch (Exception ex)
        {
            if (manual)
            {
                State.Error = $"Update check failed: {ex.Message}";
                State.StatusMessage = "Could not reach GitHub.";
            }
        }
        finally
        {
            State.Checking = false;
            StateChanged?.Invoke();
        }
    }

    public void DismissPopup()
    {
        State.ShowPopup = false;
        StateChanged?.Invoke();
    }

    public async Task DownloadAndInstallAsync(Action onExitForSwap)
    {
        if (_applying || !State.Available || string.IsNullOrEmpty(_downloadUrl)) return;
        _applying = true;
        State.Downloading = true;
        State.Progress = 0;
        State.Error = null;
        State.StatusMessage = $"Downloading Parachute v{State.LatestVersion}...";
        StateChanged?.Invoke();

        var tempDir = Path.Combine(Path.GetTempPath(), "Parachute-Update");
        Directory.CreateDirectory(tempDir);
        var stagedExe = Path.Combine(tempDir, _assetFileName);

        try
        {
            using (var resp = await _http.GetAsync(_downloadUrl, HttpCompletionOption.ResponseHeadersRead))
            {
                resp.EnsureSuccessStatusCode();
                var total = resp.Content.Headers.ContentLength ?? State.DownloadSizeBytes;
                await using var src = await resp.Content.ReadAsStreamAsync();
                await using var dst = File.Create(stagedExe);
                var buf = new byte[81920];
                long readTotal = 0;
                int lastPct = -1;
                int n;
                while ((n = await src.ReadAsync(buf)) > 0)
                {
                    await dst.WriteAsync(buf.AsMemory(0, n));
                    readTotal += n;
                    if (total > 0)
                    {
                        var pct = (int)Math.Min(100, readTotal * 100 / total);
                        if (pct != lastPct)
                        {
                            lastPct = pct;
                            State.Progress = pct;
                            StateChanged?.Invoke();
                        }
                    }
                }
            }

            if (!string.IsNullOrEmpty(_checksumUrl))
            {
                State.StatusMessage = "Verifying download checksum...";
                StateChanged?.Invoke();
                var sumsText = await _http.GetStringAsync(_checksumUrl);
                var expected = ParseExpectedHash(sumsText, _assetFileName);
                if (!string.IsNullOrEmpty(expected))
                {
                    await using var verifyStream = File.OpenRead(stagedExe);
                    var actual = Convert.ToHexString(await SHA256.HashDataAsync(verifyStream)).ToLowerInvariant();
                    if (!string.Equals(actual, expected.ToLowerInvariant(), StringComparison.OrdinalIgnoreCase))
                    {
                        File.Delete(stagedExe);
                        throw new InvalidOperationException("Downloaded file checksum did not match SHA256SUMS.txt.");
                    }
                }
            }

            var currentExe = Environment.ProcessPath
                ?? throw new InvalidOperationException("Could not determine current executable path.");

            // Update Installed Apps version string when installed under Programs\Parachute
            try
            {
                using var key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\Parachute", writable: true);
                if (key != null) key.SetValue("DisplayVersion", State.LatestVersion);
            }
            catch { }

            State.Progress = 100;
            State.StatusMessage = "Restarting with new version...";
            StateChanged?.Invoke();

            var batPath = Path.Combine(tempDir, "apply-update.cmd");
            var script =
                "@echo off\r\n" +
                "timeout /t 2 /nobreak >nul\r\n" +
                $"copy /y \"{stagedExe}\" \"{currentExe}\" >nul\r\n" +
                $"if errorlevel 1 (\r\n  timeout /t 2 /nobreak >nul\r\n  copy /y \"{stagedExe}\" \"{currentExe}\" >nul\r\n)\r\n" +
                $"start \"\" \"{currentExe}\"\r\n" +
                $"del /q \"{stagedExe}\" >nul 2>&1\r\n" +
                $"del /q \"%~f0\" >nul 2>&1\r\n";
            File.WriteAllText(batPath, script);

            Process.Start(new ProcessStartInfo("cmd.exe", $"/C \"{batPath}\"")
            {
                CreateNoWindow = true,
                UseShellExecute = false,
                WindowStyle = ProcessWindowStyle.Hidden,
            });

            onExitForSwap();
        }
        catch (Exception ex)
        {
            State.Downloading = false;
            State.Error = ex.Message;
            State.StatusMessage = "Update failed. Your current app and data are untouched.";
            _applying = false;
            StateChanged?.Invoke();
        }
    }

    private static string CleanNotes(string body)
    {
        if (string.IsNullOrWhiteSpace(body)) return "";
        var marker = body.IndexOf("\n---", StringComparison.Ordinal);
        return (marker > 0 ? body[..marker] : body).Trim();
    }

    private static string? ParseExpectedHash(string sums, string fileName)
    {
        foreach (var rawLine in sums.Split('\n'))
        {
            var line = rawLine.Trim();
            if (line.EndsWith(fileName, StringComparison.OrdinalIgnoreCase))
            {
                var parts = line.Split([' ', '\t'], StringSplitOptions.RemoveEmptyEntries);
                if (parts.Length >= 2) return parts[0];
            }
        }
        return null;
    }

    public static bool IsNewerVersion(string candidate, string current)
    {
        if (Version.TryParse(Normalize(candidate), out var c) && Version.TryParse(Normalize(current), out var cur))
        {
            return c > cur;
        }
        return false;
    }

    private static string Normalize(string v)
    {
        var clean = v.Trim().TrimStart('v', 'V').Split('-')[0];
        var parts = clean.Split('.');
        return parts.Length == 2 ? $"{clean}.0" : clean;
    }
}
