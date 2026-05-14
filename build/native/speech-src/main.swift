// speech-cli — continuous on-device speech recognition for NewsLens.
//
// Uses Apple's SFSpeechRecognizer + AVAudioEngine to transcribe the user's
// mic stream live. Emits one line of JSON per partial/final result on stdout:
//
//   {"final":false,"text":"hey jane"}
//   {"final":true,"text":"hey jane brief me on the news"}
//
// Electron spawns this binary from main.js and feeds its stdout into the
// renderer via IPC. Replaces the broken Chromium Web Speech API.
//
// Build:
//   swiftc -O -o build/native/speech-cli build/native/speech-src/main.swift
//
// Run standalone:
//   ./build/native/speech-cli

import Foundation
import Speech
import AVFoundation

// MARK: - JSON output

func emit(_ obj: [String: Any]) {
    if let data = try? JSONSerialization.data(withJSONObject: obj),
       let line = String(data: data, encoding: .utf8) {
        print(line)
        // Force a flush so Node.js receives lines immediately, not batched.
        fflush(stdout)
    }
}

func emitError(_ msg: String) {
    FileHandle.standardError.write("ERROR: \(msg)\n".data(using: .utf8)!)
    emit(["error": msg])
}

// MARK: - Permission check

func requestPermissionAndStart() {
    // Emit a boot line IMMEDIATELY so we know the binary is alive even if the
    // permission callback never fires (e.g. when invoked from a context with
    // no app identity / no TCC entry).
    emit(["status": "booted", "pid": ProcessInfo.processInfo.processIdentifier])
    SFSpeechRecognizer.requestAuthorization { status in
        switch status {
        case .authorized:
            emit(["status": "authorized"])
            startRecognition()
        case .denied:
            emitError("speech_denied")
            exit(2)
        case .restricted:
            emitError("speech_restricted")
            exit(3)
        case .notDetermined:
            emitError("speech_undetermined")
            exit(4)
        @unknown default:
            emitError("speech_unknown")
            exit(5)
        }
    }
}

// MARK: - Recognition

let audioEngine = AVAudioEngine()
var recognitionRequest: SFSpeechAudioBufferRecognitionRequest?
var recognitionTask: SFSpeechRecognitionTask?
var recognizer: SFSpeechRecognizer?
var bufferCount: Int = 0
var peakLevel: Float = 0.0

// macOS SFSpeechRecognizer has a per-task time limit (~60s). Restart the task
// periodically so recognition stays continuous over hours of listening.
let restartInterval: TimeInterval = 50

func startRecognition() {
    guard let r = SFSpeechRecognizer(locale: Locale(identifier: "en-US")), r.isAvailable else {
        emitError("recognizer_unavailable")
        exit(6)
    }
    recognizer = r
    // Force on-device recognition where possible — faster, private, no internet.
    if #available(macOS 10.15, *) {
        if r.supportsOnDeviceRecognition {
            emit(["mode": "on-device"])
        } else {
            emit(["mode": "cloud"])
        }
    }
    setupAudioAndTask()

    // Periodic restart so SFSpeechRecognizer doesn't hit its task timeout.
    Timer.scheduledTimer(withTimeInterval: restartInterval, repeats: true) { _ in
        rotateTask()
    }
}

func setupAudioAndTask() {
    let req = SFSpeechAudioBufferRecognitionRequest()
    req.shouldReportPartialResults = true
    if #available(macOS 10.15, *) {
        req.requiresOnDeviceRecognition = recognizer?.supportsOnDeviceRecognition ?? false
    }
    // Bias the recognizer toward NewsLens-relevant words so it hears
    // "Hey Jane" instead of "Hey Jean". Without this, SFSpeechRecognizer
    // routinely mishears "Jane" because "Jean" is more common in en-US.
    req.contextualStrings = [
        "Hey Jane", "Jane", "Arathy", "NewsLens",
        "BBC", "CNN", "Reuters", "Al Jazeera", "Sky News",
        "Times of India", "NDTV", "Trump", "Xi", "China",
        "Iran", "Israel", "Modi", "headlines", "briefing",
        "visualize", "video", "news"
    ]
    recognitionRequest = req

    recognitionTask = recognizer?.recognitionTask(with: req) { result, error in
        if let result = result {
            let text = result.bestTranscription.formattedString
            let isFinal = result.isFinal
            // No audio gate — SFSpeechRecognizer already does its own VAD.
            // Gating here caused word-gaps (between "Hey" and "Jane") to be
            // misread as silence and subsequent transcripts dropped. The
            // wake-word regex on the renderer side is now the only filter.
            emit(["final": isFinal, "text": text])
        }
        if let error = error {
            emit(["taskError": error.localizedDescription])
        }
    }

    let input = audioEngine.inputNode
    let format = input.outputFormat(forBus: 0)
    input.removeTap(onBus: 0)
    input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in
        bufferCount += 1
        if let chData = buffer.floatChannelData?.pointee {
            let n = Int(buffer.frameLength)
            // Compute RMS rather than just peak — more reliable indicator of
            // whether the user is actually speaking vs. ambient room tone.
            var sumSq: Float = 0
            for i in 0..<n {
                let v = chData[i]
                sumSq += v * v
            }
            let rms = sqrt(sumSq / Float(n))
            // Smoothed peak so single-buffer spikes don't fake out the gate
            peakLevel = peakLevel * 0.6 + rms * 0.4
        }
        recognitionRequest?.append(buffer)
    }

    audioEngine.prepare()
    do {
        try audioEngine.start()
        emit(["status": "listening", "format": "\(format.sampleRate)Hz \(format.channelCount)ch"])
    } catch {
        emitError("audio_start_failed: \(error.localizedDescription)")
        exit(7)
    }

    // Heartbeat — every 2s emit how many audio buffers we received + peak level.
    // If buffers=0 → audio engine isn't receiving anything (mic device issue).
    // If buffers>0 but peak<0.001 → mic is muted or wrong device.
    // If peak is high but no transcripts → SFSpeech can't parse what's spoken.
    Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { _ in
        emit([
            "heartbeat": true,
            "buffers": bufferCount,
            "peak": peakLevel,
            "engineRunning": audioEngine.isRunning,
        ])
        peakLevel = 0
    }
}

func rotateTask() {
    emit(["status": "rotating"])
    recognitionRequest?.endAudio()
    recognitionTask?.cancel()
    recognitionTask = nil
    recognitionRequest = nil
    // Brief delay so the framework releases the previous task cleanly
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) {
        let req = SFSpeechAudioBufferRecognitionRequest()
        req.shouldReportPartialResults = true
        if #available(macOS 10.15, *) {
            req.requiresOnDeviceRecognition = recognizer?.supportsOnDeviceRecognition ?? false
        }
        recognitionRequest = req
        recognitionTask = recognizer?.recognitionTask(with: req) { result, error in
            if let result = result {
                let text = result.bestTranscription.formattedString
                let isFinal = result.isFinal
                emit(["final": isFinal, "text": text])
            }
            if let error = error {
                emit(["taskError": error.localizedDescription])
            }
        }
    }
}

// MARK: - Main

signal(SIGINT) { _ in
    audioEngine.stop()
    recognitionRequest?.endAudio()
    recognitionTask?.cancel()
    exit(0)
}
signal(SIGTERM) { _ in
    audioEngine.stop()
    recognitionRequest?.endAudio()
    recognitionTask?.cancel()
    exit(0)
}

requestPermissionAndStart()
RunLoop.main.run()
