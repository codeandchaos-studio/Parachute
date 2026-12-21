using System.Diagnostics;
using System.IO;
using System.Windows;
using System.Windows.Input;
using Microsoft.Win32;

namespace Parachute.Setup;

public partial class UninstallerWindow : Window
{
    private bool _done;

    public UninstallerWindow()
    {
        InitializeComponent();
    }

    private void Header_MouseDown(object sender, MouseButtonEventArgs e)
    {
        if (e.ChangedButton == MouseButton.Left) DragMove();
    }

    private void Close_Click(object sender, RoutedEventArgs e) => Close();

    private async void Uninstall_Click(object sender, RoutedEventArgs e)
    {
        if (_done)
        {
            Close();
            return;
        }

        RemoveBtn.IsEnabled = false;
        CancelBtn.IsEnabled = false;

        try
        {
            StatusText.Text = "Closing Parachute...";
            Progress.Value = 25;

            var removeData = RemoveDataBox.IsChecked == true;
            var installDir = AppContext.BaseDirectory.TrimEnd(Path.DirectorySeparatorChar);

            await Task.Run(() =>
            {
                foreach (var p in Process.GetProcessesByName("Parachute"))
                {
                    try { p.Kill(); p.WaitForExit(3000); } catch { }
                }
            });

            StatusText.Text = "Removing shortcuts and app files...";
            Progress.Value = 65;

            await Task.Run(() =>
            {
                ShortcutHelper.TryDelete(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "Parachute.lnk"));
                var menuDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "Parachute");
                if (Directory.Exists(menuDir))
                {
                    try { Directory.Delete(menuDir, true); } catch { }
                }

                ShortcutHelper.TryDelete(Path.Combine(installDir, "Parachute.exe"));

                if (removeData)
                {
                    var dataDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Parachute");
                    if (Directory.Exists(dataDir))
                    {
                        try { Directory.Delete(dataDir, true); } catch { }
                    }
                }

                try { Registry.CurrentUser.DeleteSubKeyTree(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\Parachute", false); } catch { }
                try { Registry.CurrentUser.DeleteSubKeyTree(@"Software\Classes\*\shell\Parachute", false); } catch { }
                try { Registry.CurrentUser.DeleteSubKeyTree(@"Software\Classes\Directory\shell\Parachute", false); } catch { }
                try { using var rk = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run", true); rk?.DeleteValue("Parachute", false); } catch { }

                // Schedule cleanup of Uninstall.exe and install directory after exit
                var psi = new ProcessStartInfo("cmd.exe", $"/C timeout /t 2 /nobreak >nul & rmdir /s /q \"{installDir}\"")
                {
                    CreateNoWindow = true,
                    UseShellExecute = false,
                };
                Process.Start(psi);
            });

            Progress.Value = 100;
            StatusText.Text = "Parachute has been removed cleanly.";
            _done = true;
            RemoveBtn.Content = "Close";
            RemoveBtn.IsEnabled = true;
        }
        catch (Exception ex)
        {
            StatusText.Text = $"Uninstall failed: {ex.Message}";
            RemoveBtn.IsEnabled = true;
            CancelBtn.IsEnabled = true;
        }
    }
}
