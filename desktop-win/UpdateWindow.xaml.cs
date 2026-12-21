using System.Windows;
using System.Windows.Input;

namespace Parachute.Win;

public partial class UpdateWindow : Window
{
    private readonly UpdateManager _updater;
    private readonly Action _onExitForSwap;

    public UpdateWindow(UpdateManager updater, string currentVersion, Action onExitForSwap)
    {
        InitializeComponent();
        _updater = updater;
        _onExitForSwap = onExitForSwap;

        TitleText.Text = $"Parachute v{updater.State.LatestVersion} is ready";
        SubText.Text = $"Current version: v{currentVersion}";
        NotesText.Text = string.IsNullOrWhiteSpace(updater.State.ReleaseNotes)
            ? "Improvements and fixes are ready to install."
            : updater.State.ReleaseNotes;
        StatusText.Text = updater.State.StatusMessage;

        _updater.StateChanged += OnUpdaterChanged;
        Closed += (_, _) => _updater.StateChanged -= OnUpdaterChanged;
    }

    private void OnUpdaterChanged()
    {
        Dispatcher.BeginInvoke(() =>
        {
            DownloadBar.Value = _updater.State.Progress;
            StatusText.Text = string.IsNullOrEmpty(_updater.State.Error)
                ? _updater.State.StatusMessage
                : _updater.State.Error;
            if (!_updater.State.Downloading)
            {
                UpdateBtn.IsEnabled = true;
                LaterBtn.IsEnabled = true;
            }
        });
    }

    private void Header_MouseDown(object sender, MouseButtonEventArgs e)
    {
        if (e.ChangedButton == MouseButton.Left) DragMove();
    }

    private void Later_Click(object sender, RoutedEventArgs e)
    {
        _updater.DismissPopup();
        Close();
    }

    private async void Update_Click(object sender, RoutedEventArgs e)
    {
        UpdateBtn.IsEnabled = false;
        LaterBtn.IsEnabled = false;
        await _updater.DownloadAndInstallAsync(_onExitForSwap);
    }
}
