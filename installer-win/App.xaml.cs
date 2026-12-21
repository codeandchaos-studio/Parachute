using System.Windows;

namespace Parachute.Setup;

public partial class App : System.Windows.Application
{
    protected override void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);
        var isUninstall = e.Args.Any(a =>
            string.Equals(a, "--uninstall", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(a, "/uninstall", StringComparison.OrdinalIgnoreCase));

        Window win = isUninstall ? new UninstallerWindow() : new InstallerWindow();
        MainWindow = win;
        win.Show();
    }
}
