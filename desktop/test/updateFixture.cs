// Stand-in app and installer. Only writes observations to its own test folder.
using System;
using System.IO;
using System.Threading;

internal static class UpdateFixture {
    private static int Main(string[] args) {
        Directory.SetCurrentDirectory(AppDomain.CurrentDomain.BaseDirectory);
        if (args.Length == 0) {
            File.WriteAllText("running", "");
            for (int i = 0; i < 600 && !File.Exists("quit"); i++) Thread.Sleep(50);
            File.Delete("running");
            return 0;
        }
        File.AppendAllText("actions", String.Join(" ", args) + "\n");
        return File.Exists("fail") ? 1 : 0;
    }
}
