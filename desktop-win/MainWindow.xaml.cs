using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Windows;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;
using Application = System.Windows.Application;
using DataFormats = System.Windows.DataFormats;
using DragDropEffects = System.Windows.DragDropEffects;
using DragEventArgs = System.Windows.DragEventArgs;

namespace Parachute.Win;

public partial class MainWindow : Window
{
    private readonly SettingsStore _store;
    private readonly ProtocolEngine _engine;
    private readonly UpdateManager _updater;
    private readonly NotifyIcon _tray;
    private readonly List<string> _startupPaths;
    private readonly bool _startBackground;
    private readonly string _currentVersion;

    private WebView2? _browser;
    private UpdateWindow? _updatePopup;
    private bool _reallyExiting;
    private bool _webReady;
    private bool _booted;
    private string _wwwDir = "";

    public MainWindow(List<string>? startupPaths = null, bool startBackground = false)
    {
        _startupPaths = startupPaths ?? new List<string>();
        _startBackground = startBackground;
        _currentVersion = typeof(MainWindow).Assembly.GetName().Version?.ToString(3) ?? "1.0.0";

        InitializeComponent();
        _store = new SettingsStore();
        _engine = new ProtocolEngine(_store);
        _updater = new UpdateManager(_currentVersion);

        _engine.StateChanged += () => Dispatcher.BeginInvoke(PushState);
        _engine.Notify += msg => Dispatcher.BeginInvoke(() => ShowBalloon(msg));
        _engine.ClipboardTextReceived += text => Dispatcher.BeginInvoke(() =>
        {
            try { System.Windows.Clipboard.SetText(text); } catch { }
        });

        _updater.StateChanged += () => Dispatcher.BeginInvoke(PushState);
        _updater.UpdateAvailablePopup += () => Dispatcher.BeginInvoke(ShowCenteredUpdatePopup);

        _tray = CreateTrayIcon();
        Loaded += MainWindow_Loaded;
        Closing += MainWindow_Closing;

        _ = BootServicesAsync();
    }

    private async Task BootServicesAsync()
    {
        if (_booted) return;
        _booted = true;
        _wwwDir = ExtractEmbeddedUi();
        if (_startupPaths.Count > 0) _engine.AddFilePaths(_startupPaths);
        await _engine.StartAsync();

        // Check silently 3 seconds after launch/boot when enabled
        if (_store.Settings.AutoCheckUpdates)
        {
            _ = Task.Run(async () =>
            {
                await Task.Delay(3000);
                await _updater.CheckAsync(manual: false);
            });
        }
    }

    public void HandleExternalArgs(List<string> args)
    {
        _ = RestoreWindowAsync();
        var paths = args.Where(a => a != "__OPEN__" && (File.Exists(a) || Directory.Exists(a))).ToList();
        if (paths.Count > 0)
        {
            _engine.AddFilePaths(paths);
            ShowBalloon($"Queued {paths.Count} item(s) from Explorer");
        }
    }

    private NotifyIcon CreateTrayIcon()
    {
        var menu = new ContextMenuStrip();
        menu.Items.Add("Open Parachute", null, (_, _) => Dispatcher.Invoke(() => _ = RestoreWindowAsync()));
        menu.Items.Add("Send Latest Screenshot", null, (_, _) => Dispatcher.Invoke(() =>
        {
            _engine.QueueLatestScreenshot();
            _ = RestoreWindowAsync();
        }));
        menu.Items.Add("Check for Updates", null, (_, _) => Dispatcher.Invoke(() => _ = _updater.CheckAsync(manual: true)));
        menu.Items.Add("Open Downloads Folder", null, (_, _) => OpenFolder(_store.Settings.DownloadFolder));
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("Exit Parachute", null, (_, _) => Dispatcher.Invoke(ExitApp));

        System.Drawing.Icon icon;
        try
        {
            var stream = Application.GetResourceStream(new Uri("pack://application:,,,/parachute.ico"))?.Stream;
            icon = stream != null ? new System.Drawing.Icon(stream) : System.Drawing.SystemIcons.Application;
        }
        catch { icon = System.Drawing.SystemIcons.Application; }

        var tray = new NotifyIcon
        {
            Icon = icon,
            Text = "Parachute - Files, Free to Fly.",
            ContextMenuStrip = menu,
            Visible = true,
        };
        tray.DoubleClick += (_, _) => Dispatcher.Invoke(() => _ = RestoreWindowAsync());
        return tray;
    }

    private void ShowCenteredUpdatePopup()
    {
        if (!_updater.State.Available) return;
        // If the main window is hidden (background boot or closed to tray), pop the native lightweight update dialog
        if (!IsVisible || _browser == null)
        {
            if (_updatePopup != null && _updatePopup.IsVisible)
            {
                _updatePopup.Activate();
                return;
            }
            _updatePopup = new UpdateWindow(_updater, _currentVersion, ExitApp);
            _updatePopup.Closed += (_, _) => _updatePopup = null;
            _updatePopup.Show();
            _updatePopup.Activate();
        }
        else
        {
            PushState();
        }
    }

    private void ShowBalloon(string msg)
    {
        try
        {
            if (!IsVisible) _tray.ShowBalloonTip(2400, "Parachute", msg, ToolTipIcon.Info);
        }
        catch { }
    }

    private async Task RestoreWindowAsync()
    {
        Show();
        if (WindowState == WindowState.Minimized) WindowState = WindowState.Normal;
        Activate();
        await EnsureWebViewAsync();
    }

    private async void ExitApp()
    {
        _reallyExiting = true;
        _updatePopup?.Close();
        UnloadWebView();
        _tray.Visible = false;
        _tray.Dispose();
        await _engine.DisposeAsync();
        Application.Current.Shutdown();
    }

    private async void MainWindow_Loaded(object sender, RoutedEventArgs e)
    {
        await BootServicesAsync();
        if (!_startBackground)
        {
            await EnsureWebViewAsync();
        }
    }

    private async Task EnsureWebViewAsync()
    {
        if (_browser != null)
        {
            PushState();
            return;
        }
        if (string.IsNullOrEmpty(_wwwDir)) _wwwDir = ExtractEmbeddedUi();

        var browser = new WebView2 { DefaultBackgroundColor = System.Drawing.Color.FromArgb(250, 248, 255) };
        HostBorder.Child = browser;
        _browser = browser;
        _webReady = false;

        var userDataFolder = Path.Combine(_store.DataDirectory, "webview2");
        Directory.CreateDirectory(userDataFolder);

        // Lean browser flags drop Crashpad, background networking, extensions, and excess JS heap overhead
        var options = new CoreWebView2EnvironmentOptions
        {
            AdditionalBrowserArguments =
                "--disable-crash-reporter --disable-extensions --disable-background-networking " +
                "--disable-sync --disable-component-update --disable-default-apps " +
                "--js-flags=--max-old-space-size=64",
        };
        var env = await CoreWebView2Environment.CreateAsync(null, userDataFolder, options);
        await browser.EnsureCoreWebView2Async(env);

        browser.CoreWebView2.Settings.AreDefaultContextMenusEnabled = false;
        browser.CoreWebView2.Settings.AreDevToolsEnabled = false;
        browser.CoreWebView2.MemoryUsageTargetLevel = CoreWebView2MemoryUsageTargetLevel.Low;
        browser.CoreWebView2.PermissionRequested += (_, permArgs) =>
        {
            if (permArgs.PermissionKind == CoreWebView2PermissionKind.Camera)
            {
                permArgs.State = CoreWebView2PermissionState.Allow;
            }
        };
        browser.CoreWebView2.WebMessageReceived += CoreWebView2_WebMessageReceived;
        browser.CoreWebView2.SetVirtualHostNameToFolderMapping(
            "app.parachute.local",
            _wwwDir,
            CoreWebView2HostResourceAccessKind.Allow);
        browser.CoreWebView2.NavigationCompleted += (_, _) =>
        {
            _webReady = true;
            PushState();
        };
        browser.CoreWebView2.Navigate("https://app.parachute.local/index.html");
    }

    private void UnloadWebView()
    {
        if (_browser == null) return;
        try
        {
            _webReady = false;
            HostBorder.Child = null;
            _browser.Dispose();
        }
        catch { }
        _browser = null;
        GC.Collect(GC.MaxGeneration, GCCollectionMode.Optimized, false);
    }

    private void MainWindow_Closing(object? sender, System.ComponentModel.CancelEventArgs e)
    {
        if (!_reallyExiting && _store.Settings.MinimizeToTray)
        {
            e.Cancel = true;
            Hide();
            // Dispose WebView2 while sitting in the tray so RAM drops to ~25-35 MB with zero features lost
            UnloadWebView();
            _tray.ShowBalloonTip(1800, "Parachute", "Running in the tray with low memory to receive files anytime.", ToolTipIcon.None);
        }
        else if (!_reallyExiting)
        {
            e.Cancel = true;
            ExitApp();
        }
    }

    private void Window_DragOver(object sender, DragEventArgs e)
    {
        if (e.Data.GetDataPresent(DataFormats.FileDrop))
        {
            e.Effects = DragDropEffects.Copy;
            e.Handled = true;
        }
    }

    private void Window_Drop(object sender, DragEventArgs e)
    {
        if (e.Data.GetDataPresent(DataFormats.FileDrop) && e.Data.GetData(DataFormats.FileDrop) is string[] files)
            _engine.AddFilePaths(files);
    }

    private async void CoreWebView2_WebMessageReceived(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        try
        {
            var raw = e.TryGetWebMessageAsString();
            if (string.IsNullOrEmpty(raw)) return;
            var msg = JsonNode.Parse(raw);
            var action = msg?["action"]?.GetValue<string>() ?? "";
            var payload = msg?["payload"]?.AsObject();

            switch (action)
            {
                case "getState": PushState(); break;
                case "scan": _ = _engine.ScanNetworkAsync(); break;
                case "pickFiles": PickFiles(); break;
                case "pickFolder": PickFolder(); break;
                case "sendLatestScreenshot": _engine.QueueLatestScreenshot(); break;
                case "pasteClipboard": PasteClipboard(); break;
                case "addText": _engine.AddText(payload?["text"]?.GetValue<string>() ?? ""); break;
                case "removeStaged": _engine.RemoveStaged(payload?["id"]?.GetValue<string>() ?? ""); break;
                case "clearStaged": _engine.ClearStaged(); break;
                case "sendToPeer":
                {
                    var ip = payload?["ip"]?.GetValue<string>() ?? "";
                    var port = payload?["port"]?.GetValue<int>() ?? _store.Settings.Port;
                    var proto = payload?["protocol"]?.GetValue<string>() ?? _store.Settings.Protocol;
                    _ = _engine.SendStagedToPeerAsync(ip, port, proto);
                    break;
                }
                case "addManualPeer":
                    await _engine.ProbePeerAsync(
                        payload?["ip"]?.GetValue<string>() ?? "",
                        payload?["port"]?.GetValue<int>() ?? _store.Settings.Port,
                        payload?["protocol"]?.GetValue<string>() ?? _store.Settings.Protocol);
                    break;
                case "connectQrCode":
                    await _engine.ConnectByQrAsync(payload?["codeOrUrl"]?.GetValue<string>() ?? "");
                    break;
                case "rotateQr": _engine.RotateQrToken(); break;
                case "setQrShare":
                    _store.Settings.WebShareEnabled = payload?["enabled"]?.GetValue<bool>() ?? false;
                    _store.SaveSettings();
                    _engine.RotateQrToken();
                    break;
                case "respondIncoming":
                    _engine.RespondIncoming(
                        payload?["sessionId"]?.GetValue<string>() ?? "",
                        payload?["accept"]?.GetValue<bool>() ?? false,
                        payload?["pin"]?.GetValue<string>());
                    break;
                case "pauseTransfer": _engine.PauseTransfer(); break;
                case "resumeTransfer": _engine.ResumeTransfer(); break;
                case "cancelTransfer": _engine.CancelTransfer(payload?["sessionId"]?.GetValue<string>() ?? ""); break;
                case "dismissTransfer": _engine.DismissTransfer(); break;
                case "toggleFavorite":
                {
                    var peerNode = payload?["peer"];
                    if (peerNode != null)
                    {
                        var peer = JsonSerializer.Deserialize<PeerDevice>(peerNode.ToJsonString());
                        if (peer != null) _engine.ToggleFavorite(peer);
                    }
                    break;
                }
                case "removeFavorite": _engine.RemoveFavorite(payload?["id"]?.GetValue<string>() ?? ""); break;
                case "pickDownloadFolder":
                {
                    using var dlg = new FolderBrowserDialog
                    {
                        Description = "Choose where Parachute saves received files",
                        SelectedPath = _store.Settings.DownloadFolder,
                    };
                    if (dlg.ShowDialog() == System.Windows.Forms.DialogResult.OK && !string.IsNullOrWhiteSpace(dlg.SelectedPath))
                    {
                        _store.Settings.DownloadFolder = dlg.SelectedPath;
                        _store.SaveSettings();
                        PushState();
                    }
                    break;
                }
                case "openDownloadFolder": OpenFolder(_store.Settings.DownloadFolder); break;
                case "openHistoryItem":
                {
                    var id = payload?["id"]?.GetValue<string>() ?? "";
                    var entry = _store.History.FirstOrDefault(h => h.Id == id);
                    if (entry?.SavedPath != null && File.Exists(entry.SavedPath))
                    {
                        Process.Start(new ProcessStartInfo(entry.SavedPath) { UseShellExecute = true });
                    }
                    else if (!string.IsNullOrEmpty(entry?.SavedFolder) && Directory.Exists(entry.SavedFolder))
                    {
                        OpenFolder(entry.SavedFolder);
                    }
                    else
                    {
                        OpenFolder(_store.Settings.DownloadFolder);
                    }
                    break;
                }
                case "openHistoryFolder":
                {
                    var id = payload?["id"]?.GetValue<string>() ?? "";
                    var entry = _store.History.FirstOrDefault(h => h.Id == id);
                    if (entry?.SavedPath != null && File.Exists(entry.SavedPath))
                    {
                        Process.Start("explorer.exe", $"/select,\"{entry.SavedPath}\"");
                    }
                    else if (!string.IsNullOrEmpty(entry?.SavedFolder) && Directory.Exists(entry.SavedFolder))
                    {
                        OpenFolder(entry.SavedFolder);
                    }
                    else
                    {
                        OpenFolder(_store.Settings.DownloadFolder);
                    }
                    break;
                }
                case "clearHistory":
                    _store.History.Clear();
                    _store.SaveHistory();
                    PushState();
                    break;
                case "checkUpdates":
                    _ = _updater.CheckAsync(payload?["manual"]?.GetValue<bool>() ?? true);
                    break;
                case "installUpdate":
                    _ = _updater.DownloadAndInstallAsync(ExitApp);
                    break;
                case "dismissUpdate":
                    _updater.DismissPopup();
                    break;
                case "updateSettings":
                    if (payload != null) await ApplySettingsPatchAsync(payload);
                    break;
                case "copyText":
                {
                    var text = payload?["text"]?.GetValue<string>() ?? "";
                    if (!string.IsNullOrEmpty(text))
                    {
                        System.Windows.Clipboard.SetText(text);
                        if (_store.Settings.ClipboardAutoSync) _ = _engine.PushClipboardToFavoritesAsync(text);
                    }
                    break;
                }
                case "windowControl":
                    HandleWindowControl(payload?["cmd"]?.GetValue<string>() ?? "");
                    break;
            }
        }
        catch { }
    }

    private void PasteClipboard()
    {
        if (System.Windows.Clipboard.ContainsText())
        {
            var t = System.Windows.Clipboard.GetText();
            _engine.AddText(t);
            if (_store.Settings.ClipboardAutoSync) _ = _engine.PushClipboardToFavoritesAsync(t);
        }
        else if (System.Windows.Clipboard.ContainsImage())
        {
            var img = System.Windows.Clipboard.GetImage();
            if (img != null)
            {
                var tempPath = Path.Combine(_store.DataDirectory, $"clipboard-{DateTime.Now:yyyyMMdd-HHmmss}.png");
                var encoder = new System.Windows.Media.Imaging.PngBitmapEncoder();
                encoder.Frames.Add(System.Windows.Media.Imaging.BitmapFrame.Create(img));
                using var fs = File.Create(tempPath);
                encoder.Save(fs);
                fs.Close();
                _engine.AddFilePaths([tempPath]);
            }
        }
        else if (System.Windows.Clipboard.ContainsFileDropList())
        {
            _engine.AddFilePaths(System.Windows.Clipboard.GetFileDropList().Cast<string>().ToArray());
        }
    }

    private async Task ApplySettingsPatchAsync(JsonObject patch)
    {
        var restart = false;
        if (patch["alias"] != null) _store.Settings.Alias = patch["alias"]!.GetValue<string>();
        if (patch["avatar"] != null) _store.Settings.Avatar = patch["avatar"]!.GetValue<string>();
        if (patch["quickSave"] != null) _store.Settings.QuickSave = patch["quickSave"]!.GetValue<string>();
        if (patch["smartAutoSort"] != null) _store.Settings.SmartAutoSort = patch["smartAutoSort"]!.GetValue<bool>();
        if (patch["requirePin"] != null) _store.Settings.RequirePin = patch["requirePin"]!.GetValue<bool>();
        if (patch["pinCode"] != null) _store.Settings.PinCode = patch["pinCode"]!.GetValue<string>();
        if (patch["minimizeToTray"] != null) _store.Settings.MinimizeToTray = patch["minimizeToTray"]!.GetValue<bool>();
        if (patch["autoStart"] != null) _store.Settings.AutoStart = patch["autoStart"]!.GetValue<bool>();
        if (patch["contextMenuEnabled"] != null) _store.Settings.ContextMenuEnabled = patch["contextMenuEnabled"]!.GetValue<bool>();
        if (patch["clipboardAutoSync"] != null) _store.Settings.ClipboardAutoSync = patch["clipboardAutoSync"]!.GetValue<bool>();
        if (patch["autoCheckUpdates"] != null) _store.Settings.AutoCheckUpdates = patch["autoCheckUpdates"]!.GetValue<bool>();
        if (patch["saveTextToHistory"] != null) _store.Settings.SaveTextToHistory = patch["saveTextToHistory"]!.GetValue<bool>();
        if (patch["hasSeenWelcome"] != null) _store.Settings.HasSeenWelcome = patch["hasSeenWelcome"]!.GetValue<bool>();
        if (patch["port"] != null)
        {
            var next = patch["port"]!.GetValue<int>();
            if (next != _store.Settings.Port) { _store.Settings.Port = next; restart = true; }
        }
        if (patch["multicastAddress"] != null)
        {
            var next = patch["multicastAddress"]!.GetValue<string>();
            if (next != _store.Settings.MulticastAddress) { _store.Settings.MulticastAddress = next; restart = true; }
        }
        if (patch["protocol"] != null)
        {
            var next = patch["protocol"]!.GetValue<string>();
            if (next != _store.Settings.Protocol) { _store.Settings.Protocol = next; restart = true; }
        }
        _store.SaveSettings();
        if (restart) await _engine.StartAsync();
        else PushState();
    }

    private void PickFiles()
    {
        using var dlg = new OpenFileDialog { Multiselect = true, Title = "Choose files to send with Parachute" };
        if (dlg.ShowDialog() == System.Windows.Forms.DialogResult.OK) _engine.AddFilePaths(dlg.FileNames);
    }

    private void PickFolder()
    {
        using var dlg = new FolderBrowserDialog { Description = "Choose a folder to queue with Parachute" };
        if (dlg.ShowDialog() == System.Windows.Forms.DialogResult.OK && !string.IsNullOrWhiteSpace(dlg.SelectedPath))
            _engine.AddFilePaths([dlg.SelectedPath]);
    }

    private static void OpenFolder(string path)
    {
        try { Directory.CreateDirectory(path); Process.Start("explorer.exe", $"\"{path}\""); } catch { }
    }

    private void HandleWindowControl(string cmd)
    {
        switch (cmd)
        {
            case "minimize": WindowState = WindowState.Minimized; break;
            case "maximize": WindowState = WindowState == WindowState.Maximized ? WindowState.Normal : WindowState.Maximized; break;
            case "close": Close(); break;
            case "drag": try { DragMove(); } catch { } break;
        }
    }

    private void PushState()
    {
        if (!_webReady || _browser?.CoreWebView2 == null) return;
        try
        {
            var snap = _engine.BuildSnapshot();
            snap.UpdateState = _updater.State;
            var json = JsonSerializer.Serialize(new { type = "state", payload = snap });
            _browser.CoreWebView2.PostWebMessageAsJson(json);
        }
        catch { }
    }

    private string ExtractEmbeddedUi()
    {
        var outDir = Path.Combine(_store.DataDirectory, "www");
        if (Directory.Exists(outDir)) { try { Directory.Delete(outDir, true); } catch { } }
        Directory.CreateDirectory(outDir);

        using var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("Parachute.Win.wwwroot.zip");
        if (stream != null)
        {
            using var archive = new ZipArchive(stream, ZipArchiveMode.Read);
            archive.ExtractToDirectory(outDir, overwriteFiles: true);
        }
        return outDir;
    }
}
