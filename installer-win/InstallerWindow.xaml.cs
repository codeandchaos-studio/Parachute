using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Windows;
using System.Windows.Forms;
using System.Windows.Input;
using Microsoft.Win32;

namespace Parachute.Setup;

public partial class InstallerWindow : Window
{
    private bool _finished;
    private string _installedExe = "";

    public InstallerWindow()
    {
        InitializeComponent();
        var defaultDir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "Programs",
            "Parachute");
        PathBox.Text = defaultDir;
        var ver = Assembly.GetExecutingAssembly().GetName().Version?.ToString(3) ?? "1.0.0";
        VersionLabel.Text = $"v{ver}";
    }

    private void Header_MouseDown(object sender, MouseButtonEventArgs e)
    {
        if (e.ChangedButton == MouseButton.Left) DragMove();
    }

    private void Close_Click(object sender, RoutedEventArgs e) => Close();

    private void Browse_Click(object sender, RoutedEventArgs e)
    {
        using var dlg = new FolderBrowserDialog
        {
            Description = "Select a folder to install Parachute",
            SelectedPath = PathBox.Text,
        };
        if (dlg.ShowDialog() == System.Windows.Forms.DialogResult.OK && !string.IsNullOrWhiteSpace(dlg.SelectedPath))
        {
            PathBox.Text = dlg.SelectedPath;
        }
    }

    private async void Install_Click(object sender, RoutedEventArgs e)
    {
        if (_finished)
        {
            if (LaunchBox.IsChecked == true && File.Exists(_installedExe))
            {
                Process.Start(new ProcessStartInfo(_installedExe) { UseShellExecute = true });
            }
            Close();
            return;
        }

        var targetDir = PathBox.Text.Trim();
        if (string.IsNullOrWhiteSpace(targetDir))
        {
            StatusText.Text = "Please choose an install folder first.";
            return;
        }

        InstallBtn.IsEnabled = false;
        CancelBtn.IsEnabled = false;
        PathBox.IsEnabled = false;

        try
        {
            StatusText.Text = "Preparing folder...";
            InstallProgress.Value = 15;
            await Task.Run(() =>
            {
                Directory.CreateDirectory(targetDir);
                foreach (var p in Process.GetProcessesByName("Parachute"))
                {
                    try { p.Kill(); p.WaitForExit(3000); } catch { }
                }
            });

            StatusText.Text = "Copying Parachute files...";
            InstallProgress.Value = 45;

            _installedExe = Path.Combine(targetDir, "Parachute.exe");
            var uninstallerExe = Path.Combine(targetDir, "Uninstall.exe");

            await Task.Run(() =>
            {
                using var payload = Assembly.GetExecutingAssembly().GetManifestResourceStream("Parachute.Setup.payload.exe")
                    ?? throw new InvalidOperationException("Setup payload is missing from this installer.");
                using var dst = File.Create(_installedExe);
                payload.CopyTo(dst);

                // Copy this branded installer executable as Uninstall.exe
                var selfPath = Environment.ProcessPath;
                if (!string.IsNullOrEmpty(selfPath) && File.Exists(selfPath))
                {
                    File.Copy(selfPath, uninstallerExe, overwrite: true);
                }
            });

            StatusText.Text = "Creating shortcuts...";
            InstallProgress.Value = 75;

            var createDesktop = DesktopShortcutBox.IsChecked == true;
            var createStartMenu = StartMenuBox.IsChecked == true;
            var createContextMenu = ContextMenuBox.IsChecked == true;
            var createAutoStart = AutoStartBox.IsChecked == true;

            await Task.Run(() =>
            {
                if (createDesktop)
                {
                    var desktopLink = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "Parachute.lnk");
                    ShortcutHelper.CreateShortcut(desktopLink, _installedExe, "Parachute: Files, Free to Fly.", _installedExe);
                }

                if (createStartMenu)
                {
                    var menuDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "Parachute");
                    Directory.CreateDirectory(menuDir);
                    ShortcutHelper.CreateShortcut(Path.Combine(menuDir, "Parachute.lnk"), _installedExe, "Parachute: Files, Free to Fly.", _installedExe);
                    ShortcutHelper.CreateShortcut(Path.Combine(menuDir, "Uninstall Parachute.lnk"), uninstallerExe, "Uninstall Parachute", uninstallerExe, "--uninstall");
                }

                if (createContextMenu)
                {
                    foreach (var root in new[] { @"Software\Classes\*\shell\Parachute", @"Software\Classes\Directory\shell\Parachute" })
                    {
                        using var ctxKey = Registry.CurrentUser.CreateSubKey(root);
                        ctxKey.SetValue("", "Send with Parachute");
                        ctxKey.SetValue("Icon", $"\"{_installedExe}\",0");
                        using var cmdKey = ctxKey.CreateSubKey("command");
                        cmdKey.SetValue("", $"\"{_installedExe}\" --send \"%1\"");
                    }
                }

                if (createAutoStart)
                {
                    using var runKey = Registry.CurrentUser.CreateSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run");
                    runKey.SetValue("Parachute", $"\"{_installedExe}\" --background");
                }

                RegisterUninstaller(targetDir, _installedExe, uninstallerExe);
            });

            InstallProgress.Value = 100;
            StatusText.Text = "Parachute is installed and ready.";
            _finished = true;
            InstallBtn.Content = LaunchBox.IsChecked == true ? "Launch & Finish" : "Finish";
            InstallBtn.IsEnabled = true;
        }
        catch (Exception ex)
        {
            StatusText.Text = $"Install failed: {ex.Message}";
            InstallBtn.IsEnabled = true;
            CancelBtn.IsEnabled = true;
            PathBox.IsEnabled = true;
        }
    }

    private static void RegisterUninstaller(string installDir, string exePath, string uninstallExe)
    {
        var ver = Assembly.GetExecutingAssembly().GetName().Version?.ToString(3) ?? "1.0.0";
        long sizeKb = 0;
        try { sizeKb = new FileInfo(exePath).Length / 1024; } catch { }

        using var key = Registry.CurrentUser.CreateSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\Parachute");
        key.SetValue("DisplayName", "Parachute");
        key.SetValue("DisplayVersion", ver);
        key.SetValue("Publisher", "CODE & CHAOS");
        key.SetValue("URLInfoAbout", "https://codeandchaos.dpdns.org/");
        key.SetValue("InstallLocation", installDir);
        key.SetValue("DisplayIcon", exePath);
        key.SetValue("UninstallString", $"\"{uninstallExe}\" --uninstall");
        key.SetValue("QuietUninstallString", $"\"{uninstallExe}\" --uninstall");
        key.SetValue("NoModify", 1, RegistryValueKind.DWord);
        key.SetValue("NoRepair", 1, RegistryValueKind.DWord);
        key.SetValue("EstimatedSize", (int)Math.Min(int.MaxValue, sizeKb), RegistryValueKind.DWord);
    }
}
