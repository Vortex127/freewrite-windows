// freewrite-transcriber — Windows built-in dictation helper
//
// Compiled at runtime with the .NET Framework's csc.exe (present on all
// Windows 10/11 machines, no extra install needed). Uses System.Speech's
// dictation engine — the classic built-in Windows speech recognition.
//
// Protocol:
//   - Writes growing transcript text to stdout (plain UTF-8, flushed).
//   - Reads stdin lines. On "STOP" it finalises recognition and exits 0.
//
// The engine writes raw words with little punctuation, mirroring the mac
// app's behaviour of building a plain transcript that is finalised
// (capitalised / punctuated) by the caller.

using System;
using System.IO;
using System.Speech.Recognition;

class Transcriber
{
    static volatile bool stopRequested = false;
    static SpeechRecognitionEngine engine;

    [STAThread]
    static int Main()
    {
        Console.OutputEncoding = System.Text.Encoding.UTF8;

        try
        {
            engine = new SpeechRecognitionEngine();
            engine.SetInputToDefaultAudioDevice();
            engine.LoadGrammar(new DictationGrammar());

            engine.SpeechRecognized += (s, e) =>
            {
                if (e.Result == null) return;
                var text = e.Result.Text;
                if (string.IsNullOrEmpty(text)) return;
                if (text == "Stop" || text == "stop") return; // "stop" is a common false trigger
                try
                {
                    Console.Write(text + " ");
                    Console.Out.Flush();
                }
                catch { }
            };

            engine.RecognizeAsync(RecognizeMode.Multiple);

            string line;
            while (!stopRequested && (line = Console.ReadLine()) != null)
            {
                if (line.Trim() == "STOP")
                {
                    stopRequested = true;
                    break;
                }
            }

            try
            {
                engine.RecognizeAsyncCancel();
                System.Threading.Thread.Sleep(300); // let the last phrase land
            }
            catch { }

            try { engine.Dispose(); } catch { }
            return 0;
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine("transcriber-fatal: " + ex.Message);
            return 1;
        }
    }
}
