using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;

namespace Parachute.Setup;

public static class ShortcutHelper
{
    public static void CreateShortcut(string linkPath, string targetPath, string description, string iconPath, string arguments = "")
    {
        var dir = Path.GetDirectoryName(linkPath);
        if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);

        var shellType = Type.GetTypeFromProgID("WScript.Shell")
            ?? throw new InvalidOperationException("Windows Script Host COM object is unavailable.");
        var shell = Activator.CreateInstance(shellType)
            ?? throw new InvalidOperationException("Could not initialize Windows Script Host.");

        try
        {
            var shortcut = shellType.InvokeMember(
                "CreateShortcut",
                BindingFlags.InvokeMethod,
                null,
                shell,
                [linkPath]) ?? throw new InvalidOperationException("CreateShortcut returned null.");

            var st = shortcut.GetType();
            st.InvokeMember("TargetPath", BindingFlags.SetProperty, null, shortcut, [targetPath]);
            st.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, shortcut, [Path.GetDirectoryName(targetPath) ?? ""]);
            st.InvokeMember("Description", BindingFlags.SetProperty, null, shortcut, [description]);
            st.InvokeMember("IconLocation", BindingFlags.SetProperty, null, shortcut, [$"{iconPath},0"]);
            if (!string.IsNullOrEmpty(arguments))
            {
                st.InvokeMember("Arguments", BindingFlags.SetProperty, null, shortcut, [arguments]);
            }
            st.InvokeMember("Save", BindingFlags.InvokeMethod, null, shortcut, null);

            if (RuntimeInformation.IsOSPlatform(OSPlatform.Windows))
            {
                Marshal.FinalReleaseComObject(shortcut);
            }
        }
        finally
        {
            if (RuntimeInformation.IsOSPlatform(OSPlatform.Windows))
            {
                Marshal.FinalReleaseComObject(shell);
            }
        }
    }

    public static void TryDelete(string path)
    {
        try
        {
            if (File.Exists(path)) File.Delete(path);
        }
        catch { }
    }
}
