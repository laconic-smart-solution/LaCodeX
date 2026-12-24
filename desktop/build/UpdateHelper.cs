// Built as a Windows GUI executable. Run from the staged download directory so
// the installer can replace the complete application, including the original helper.
using System;
using System.Diagnostics;
using System.IO;
using System.Security.Cryptography;
using System.Windows.Forms;

internal static class UpdateHelper {
    private static int Main(string[] args) {
        int pid;
        long build;
        if (args.Length != 3 || !int.TryParse(args[0], out pid) ||
            !long.TryParse(args[1], out build) || build <= 0) return 1;

        string setup = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "setup.exe");
        string app;
        bool installed = false;
        try {
            using (var parent = Process.GetProcessById(pid))
            using (var file = File.OpenRead(setup))
            using (var hash = SHA256.Create()) {
                app = parent.MainModule.FileName;
                // Acquire a handle before READY, even if the app exits immediately.
                if (parent.Handle == IntPtr.Zero) return 1;
                string digest = BitConverter.ToString(hash.ComputeHash(file)).Replace("-", "");
                if (!String.Equals(digest, args[2], StringComparison.OrdinalIgnoreCase)) return 2;
                // Keep the installer open read-only until Windows has started it.
                Console.WriteLine("READY");
                Console.Out.Flush();
                if (!parent.WaitForExit(120000)) return 3;
                try {
                    // Assisted NSIS launches the app itself only with --force-run.
                    // We own the single restart so we can also recover on failure.
                    using (var child = Process.Start(new ProcessStartInfo(setup, "/S --updated") {
                        UseShellExecute = false, CreateNoWindow = true,
                        WorkingDirectory = Path.GetDirectoryName(setup)
                    })) {
                        child.WaitForExit();
                        installed = child.ExitCode == 0;
                    }
                } catch (Exception) {
                    installed = false;
                }
            }
        } catch (Exception) {
            // Before READY the running app reports the launch failure.
            return 1;
        }
        try {
            Process.Start(new ProcessStartInfo(app, installed ? "--laconic-updated=" + build : "--laconic-update-failed") {
                UseShellExecute = false, WorkingDirectory = Path.GetDirectoryName(app)
            });
        } catch (Exception) {
            MessageBox.Show("Laconic AI Workspace could not reopen. Start it from the Start menu or reinstall it.",
                "Laconic AI Workspace", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 4;
        }
        return installed ? 0 : 5;
    }
}
