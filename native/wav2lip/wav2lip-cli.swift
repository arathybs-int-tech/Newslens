// wav2lip-cli — drives the Companion's Wav2Lip CoreML model to generate a
// lip-synced video of Jane Burton speaking arbitrary audio.
//
// Usage:
//   wav2lip-cli inspect
//   wav2lip-cli extract-face   <video.mp4> <out.jpg>
//   wav2lip-cli decode-mp3     <audio.mp3> <out.wav>
//   wav2lip-cli generate       <face.jpg> <audio.mp3> <out.mp4>

import Foundation
import CoreML
import AVFoundation
import CoreImage
import Vision
import Accelerate

let NAPSTER_RES = "/Applications/Napster.app/Contents/Resources"
let FPS: Int32 = 25
let MEL_BINS = 80
let MEL_FRAMES_PER_INFERENCE = 16
let SAMPLE_RATE: Double = 16000
let WIN_SIZE = 800
let HOP_SIZE = 200

func die(_ msg: String) -> Never {
    FileHandle.standardError.write((msg + "\n").data(using: .utf8)!)
    exit(1)
}
func logIt(_ msg: String) {
    FileHandle.standardError.write(("[w2l] " + msg + "\n").data(using: .utf8)!)
}

// MARK: - Image helpers

func loadCGImage(_ path: String) -> CGImage? {
    let url = URL(fileURLWithPath: path)
    guard let src = CGImageSourceCreateWithURL(url as CFURL, nil) else { return nil }
    return CGImageSourceCreateImageAtIndex(src, 0, nil)
}

func ciToPixelBuffer(_ image: CIImage, width: Int, height: Int) -> CVPixelBuffer? {
    let attrs: [CFString: Any] = [
        kCVPixelBufferCGImageCompatibilityKey: true,
        kCVPixelBufferCGBitmapContextCompatibilityKey: true,
    ]
    var pb: CVPixelBuffer?
    let st = CVPixelBufferCreate(kCFAllocatorDefault, width, height, kCVPixelFormatType_32BGRA, attrs as CFDictionary, &pb)
    guard st == kCVReturnSuccess, let buf = pb else { return nil }
    let ctx = CIContext()
    ctx.render(image, to: buf)
    return buf
}

// Detect face in source image using FACIAL LANDMARKS (not just bounding box).
// We anchor the 96×96 crop on the actual MOUTH position so Wav2Lip's generated
// lip patch (which sits in the bottom half of its 96×96 output) lands exactly
// on the user's lips — not on the chin or upper lip.
//
// Wav2Lip's training data has the mouth centered around y ≈ 0.72 of the
// 96×96 crop. We size and position the crop so the detected mouth-center
// lands at exactly that vertical position.
func cropFace96(_ src: CGImage) -> (face: CIImage, rect: CGRect) {
    let w = CGFloat(src.width), h = CGFloat(src.height)
    let landmarksRequest = VNDetectFaceLandmarksRequest()
    let handler = VNImageRequestHandler(cgImage: src, options: [:])
    try? handler.perform([landmarksRequest])

    var faceRect: CGRect

    if let obs = landmarksRequest.results?.first,
       let landmarks = obs.landmarks,
       let outerLips = landmarks.outerLips ?? landmarks.innerLips {
        // Compute mouth center in image coords from the landmark points.
        // Landmark points are normalized [0..1] within obs.boundingBox.
        let bb = obs.boundingBox
        let bbPixelX = bb.minX * w
        let bbPixelY = bb.minY * h
        let bbPixelW = bb.width * w
        let bbPixelH = bb.height * h
        var sumX: CGFloat = 0, sumY: CGFloat = 0
        let pts = outerLips.normalizedPoints
        for p in pts {
            sumX += CGFloat(p.x) * bbPixelW + bbPixelX
            sumY += CGFloat(p.y) * bbPixelH + bbPixelY
        }
        let mouthCx = sumX / CGFloat(pts.count)
        let mouthCyCI = sumY / CGFloat(pts.count) // CI origin = bottom-left

        // Use the BIGGER of bounding box width or height × 1.4 so the crop
        // includes a generous margin of skin around the mouth (helps the
        // blend mask hide the boundary).
        let baseSize = max(bbPixelW, bbPixelH) * 1.4
        let cropSize = baseSize

        // Position so mouth-center lands at 72% from the TOP of the crop.
        // In CI coords (origin bottom-left), top = cropOriginY + cropSize.
        // We want mouthCyCI = cropOriginY + cropSize * (1 - 0.72)
        //                  = cropOriginY + cropSize * 0.28
        // → cropOriginY (CI) = mouthCyCI - cropSize * 0.28
        let cropMinXImage = mouthCx - cropSize / 2
        // In image coords (origin top-left, Y down):
        //   mouth Y in image = h - mouthCyCI
        let mouthYImage = h - mouthCyCI
        let cropMinYImage = mouthYImage - cropSize * 0.72  // mouth at 72% from top
        faceRect = CGRect(x: cropMinXImage, y: cropMinYImage, width: cropSize, height: cropSize)

        // Clamp to image bounds (CoreImage will black-out areas outside)
        if faceRect.minX < 0 { faceRect.origin.x = 0 }
        if faceRect.minY < 0 { faceRect.origin.y = 0 }
        if faceRect.maxX > w { faceRect.origin.x = w - faceRect.width }
        if faceRect.maxY > h { faceRect.origin.y = h - faceRect.height }

        FileHandle.standardError.write("landmarks: mouth=(\(Int(mouthCx)),\(Int(mouthYImage))) cropSize=\(Int(cropSize))\n".data(using: .utf8)!)
    } else if let obs = (try? {
        let r = VNDetectFaceRectanglesRequest()
        try VNImageRequestHandler(cgImage: src, options: [:]).perform([r])
        return r.results?.first
    }()) {
        // Landmark detection failed — fall back to bounding box with biased pad
        // (more bottom pad than top so the mouth lands in the lower half).
        let bb = obs.boundingBox
        let x = bb.minX * w
        let y = (1 - bb.maxY) * h
        var fr = CGRect(x: x, y: y, width: bb.width * w, height: bb.height * h)
        let padX = fr.width * 0.15
        let padTop = fr.height * 0.05    // less top pad — keeps forehead out
        let padBottom = fr.height * 0.35 // more bottom pad — pulls mouth higher in crop
        fr = CGRect(x: fr.minX - padX, y: fr.minY - padTop,
                    width: fr.width + 2 * padX,
                    height: fr.height + padTop + padBottom)
        faceRect = fr
        FileHandle.standardError.write("fallback bbox crop\n".data(using: .utf8)!)
    } else {
        // No face at all — use a center default
        let s = min(w, h) * 0.5
        faceRect = CGRect(x: (w - s) / 2, y: (h - s) / 3, width: s, height: s)
        FileHandle.standardError.write("no-face fallback\n".data(using: .utf8)!)
    }

    let ci = CIImage(cgImage: src)
    let cropRectCI = CGRect(x: faceRect.minX, y: h - faceRect.maxY, width: faceRect.width, height: faceRect.height)
    let cropped = ci.cropped(to: cropRectCI)
    let scale = 96.0 / faceRect.width
    let scaled = cropped.transformed(by: .init(scaleX: scale, y: scale))
    let normalized = scaled.transformed(by: .init(translationX: -scaled.extent.minX, y: -scaled.extent.minY))
    return (normalized.cropped(to: CGRect(x: 0, y: 0, width: 96, height: 96)), faceRect)
}

func maskBottomHalf(_ face: CIImage) -> CIImage {
    let black = CIImage(color: .black).cropped(to: CGRect(x: 0, y: 0, width: 96, height: 48))
    let topHalf = face.cropped(to: CGRect(x: 0, y: 48, width: 96, height: 48))
    return topHalf.composited(over: black).cropped(to: CGRect(x: 0, y: 0, width: 96, height: 96))
}

// MARK: - Audio (MP3 → 16 kHz mono Float32 PCM)

func decodeAudio(_ path: String) -> [Float] {
    let url = URL(fileURLWithPath: path)
    let file: AVAudioFile
    do { file = try AVAudioFile(forReading: url) } catch { die("decode open: \(error)") }
    let dst = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: SAMPLE_RATE, channels: 1, interleaved: false)!
    guard let converter = AVAudioConverter(from: file.processingFormat, to: dst) else { die("converter") }
    let cap = AVAudioFrameCount(Double(file.length) * SAMPLE_RATE / file.processingFormat.sampleRate) + AVAudioFrameCount(SAMPLE_RATE)
    guard let out = AVAudioPCMBuffer(pcmFormat: dst, frameCapacity: cap) else { die("out buf") }
    var fed = false
    var err: NSError?
    _ = converter.convert(to: out, error: &err) { _, sp in
        if fed { sp.pointee = .endOfStream; return nil }
        fed = true
        guard let src = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: AVAudioFrameCount(file.length)) else { return nil }
        do { try file.read(into: src) } catch { return nil }
        sp.pointee = .haveData
        return src
    }
    if let e = err { die("convert: \(e)") }
    let n = Int(out.frameLength)
    let p = out.floatChannelData![0]
    return Array(UnsafeBufferPointer(start: p, count: n))
}

// MARK: - Mel spectrogram

func makeMelFilterbank(nFft: Int, nMels: Int, sampleRate: Double, fMin: Double = 55.0, fMax: Double = 7600.0) -> [[Float]] {
    func hzToMel(_ f: Double) -> Double { 2595 * log10(1 + f / 700) }
    func melToHz(_ m: Double) -> Double { 700 * (pow(10, m / 2595) - 1) }
    let melMin = hzToMel(fMin), melMax = hzToMel(fMax)
    let melPoints = (0...(nMels + 1)).map { melMin + Double($0) * (melMax - melMin) / Double(nMels + 1) }
    let hzPoints = melPoints.map(melToHz)
    let binPoints = hzPoints.map { floor((Double(nFft) + 1) * $0 / sampleRate) }
    var fb = [[Float]](repeating: [Float](repeating: 0, count: nFft / 2 + 1), count: nMels)
    for m in 1...nMels {
        let l = Int(binPoints[m - 1]), c = Int(binPoints[m]), r = Int(binPoints[m + 1])
        if c > l {
            for k in l..<c { fb[m - 1][k] = Float((Double(k) - Double(l)) / Double(c - l)) }
        }
        if r > c {
            for k in c..<r { fb[m - 1][k] = Float((Double(r) - Double(k)) / Double(r - c)) }
        }
    }
    return fb
}

func computeMelSpectrogram(audio: [Float]) -> [[Float]] {
    let nFft = WIN_SIZE
    let nBins = nFft / 2 + 1
    let nFrames = max(0, (audio.count - WIN_SIZE) / HOP_SIZE + 1)
    logIt("audio frames=\(audio.count) (\(String(format: "%.2f", Double(audio.count) / SAMPLE_RATE))s) → mel frames=\(nFrames)")

    var hann = [Float](repeating: 0, count: WIN_SIZE)
    vDSP_hann_window(&hann, vDSP_Length(WIN_SIZE), Int32(vDSP_HANN_NORM))
    let fb = makeMelFilterbank(nFft: nFft, nMels: MEL_BINS, sampleRate: SAMPLE_RATE)

    let log2n = vDSP_Length(log2(Double(nFft)))
    guard let fft = vDSP_create_fftsetup(log2n, Int32(kFFTRadix2)) else { die("fft setup") }
    defer { vDSP_destroy_fftsetup(fft) }

    var mels = [[Float]](repeating: [Float](repeating: 0, count: MEL_BINS), count: nFrames)
    var frame = [Float](repeating: 0, count: WIN_SIZE)
    var real = [Float](repeating: 0, count: nFft / 2)
    var imag = [Float](repeating: 0, count: nFft / 2)
    var mag = [Float](repeating: 0, count: nBins)

    for f in 0..<nFrames {
        let start = f * HOP_SIZE
        for i in 0..<WIN_SIZE { frame[i] = audio[start + i] * hann[i] }
        var splitComplex = DSPSplitComplex(realp: &real, imagp: &imag)
        frame.withUnsafeBufferPointer { fp in
            fp.baseAddress!.withMemoryRebound(to: DSPComplex.self, capacity: nFft / 2) { cp in
                vDSP_ctoz(cp, 2, &splitComplex, 1, vDSP_Length(nFft / 2))
            }
        }
        vDSP_fft_zrip(fft, &splitComplex, 1, log2n, Int32(FFT_FORWARD))
        vDSP_zvabs(&splitComplex, 1, &mag, 1, vDSP_Length(nFft / 2))
        if nBins > nFft / 2 { mag[nFft / 2] = abs(imag[0]) }

        for m in 0..<MEL_BINS {
            var v: Float = 0
            for k in 0..<nBins { v += fb[m][k] * mag[k] * mag[k] }
            mels[f][m] = max(1e-5, v)
        }
    }
    // Wav2Lip preprocessing (from the original Python repo):
    //   _amp_to_db(x)  = 20*log10(max(1e-5, x)) - ref_level_db   (ref=20)
    //   _normalize(S)  = clip((2*max_abs)*((S - min_level_db)/-min_level_db) - max_abs,  -max_abs, max_abs)
    //                  with max_abs=4, min_level_db=-100
    // Combined:        clip(0.08*(20*log10(mel) - 20) + 4, -4, 4)
    //                = clip(1.6*log10(mel) + 2.4, -4, 4)
    // A previous version used  -4  instead of  +4  at the end which clamped
    // almost every mel frame to silence — that produced static lips.
    for f in 0..<nFrames {
        for m in 0..<MEL_BINS {
            let S = 20 * log10(mels[f][m]) - 20            // _amp_to_db
            let norm = 0.08 * (S + 100) - 4                // _normalize w/ max_abs=4, min_level_db=-100
            mels[f][m] = max(-4, min(4, Float(norm)))
        }
    }
    return mels
}

// MARK: - Wav2Lip inference

func makeMelArray(_ chunk: [[Float]]) -> MLMultiArray {
    guard let arr = try? MLMultiArray(shape: [1, 1, NSNumber(value: MEL_BINS), NSNumber(value: MEL_FRAMES_PER_INFERENCE)], dataType: .float32) else { die("mel array") }
    let ptr = arr.dataPointer.bindMemory(to: Float.self, capacity: MEL_BINS * MEL_FRAMES_PER_INFERENCE)
    for t in 0..<MEL_FRAMES_PER_INFERENCE {
        let src = t < chunk.count ? chunk[t] : [Float](repeating: 0, count: MEL_BINS)
        for m in 0..<MEL_BINS {
            ptr[m * MEL_FRAMES_PER_INFERENCE + t] = src[m]
        }
    }
    return arr
}

func runInference(model: MLModel, face: CVPixelBuffer, mask: CVPixelBuffer, mels: MLMultiArray) -> CIImage? {
    guard let provider = try? MLDictionaryFeatureProvider(dictionary: [
        "face_image": MLFeatureValue(pixelBuffer: face),
        "mask_image": MLFeatureValue(pixelBuffer: mask),
        "mels": MLFeatureValue(multiArray: mels),
    ]) else { return nil }
    guard let result = try? model.prediction(from: provider) else { return nil }
    guard let pb = result.featureValue(for: "output")?.imageBufferValue else { return nil }
    return CIImage(cvPixelBuffer: pb)
}

// MARK: - MP4 encode + mux audio into the same file

// Step 1: write a video-only MP4.
func writeVideoOnlyMp4(frames: [CGImage], width: Int, height: Int, fps: Int32, to outURL: URL) {
    try? FileManager.default.removeItem(at: outURL)
    guard let writer = try? AVAssetWriter(outputURL: outURL, fileType: .mp4) else { die("asset writer") }
    let videoSettings: [String: Any] = [
        AVVideoCodecKey: AVVideoCodecType.h264,
        AVVideoWidthKey: width,
        AVVideoHeightKey: height,
    ]
    let videoInput = AVAssetWriterInput(mediaType: .video, outputSettings: videoSettings)
    videoInput.expectsMediaDataInRealTime = false
    let pixelAttrs: [String: Any] = [
        kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
        kCVPixelBufferWidthKey as String: width,
        kCVPixelBufferHeightKey as String: height,
    ]
    let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: videoInput, sourcePixelBufferAttributes: pixelAttrs)
    writer.add(videoInput)
    writer.startWriting()
    writer.startSession(atSourceTime: .zero)
    let ctx = CIContext()
    for (i, img) in frames.enumerated() {
        while !videoInput.isReadyForMoreMediaData { Thread.sleep(forTimeInterval: 0.01) }
        guard let pool = adaptor.pixelBufferPool else { continue }
        var pb: CVPixelBuffer?
        CVPixelBufferPoolCreatePixelBuffer(nil, pool, &pb)
        guard let buf = pb else { continue }
        ctx.render(CIImage(cgImage: img), to: buf)
        let t = CMTime(value: CMTimeValue(i), timescale: fps)
        adaptor.append(buf, withPresentationTime: t)
    }
    videoInput.markAsFinished()
    let done = DispatchSemaphore(value: 0)
    writer.finishWriting { done.signal() }
    done.wait()
    logIt("video-only mp4 written: \(outURL.path) frames=\(frames.count) status=\(writer.status.rawValue)")
}

// Step 2: mux the audio track from an external MP3 into the video MP4.
// Returns a composed MP4 with both tracks — perfect sync, single file.
func muxAudioIntoVideo(videoURL: URL, audioURL: URL, to finalURL: URL) {
    let videoAsset = AVURLAsset(url: videoURL)
    let audioAsset = AVURLAsset(url: audioURL)
    let composition = AVMutableComposition()

    // Add video track
    guard let videoSrcTrack = videoAsset.tracks(withMediaType: .video).first else { die("no video track") }
    let videoCompTrack = composition.addMutableTrack(withMediaType: .video, preferredTrackID: kCMPersistentTrackID_Invalid)
    let vidRange = CMTimeRange(start: .zero, duration: videoAsset.duration)
    try? videoCompTrack?.insertTimeRange(vidRange, of: videoSrcTrack, at: .zero)

    // Add audio track (clip to video's duration so it doesn't extend past)
    if let audioSrcTrack = audioAsset.tracks(withMediaType: .audio).first {
        let audioCompTrack = composition.addMutableTrack(withMediaType: .audio, preferredTrackID: kCMPersistentTrackID_Invalid)
        let audioDur = min(audioAsset.duration.seconds, videoAsset.duration.seconds)
        let audioRange = CMTimeRange(start: .zero, duration: CMTime(seconds: audioDur, preferredTimescale: 600))
        try? audioCompTrack?.insertTimeRange(audioRange, of: audioSrcTrack, at: .zero)
    }

    try? FileManager.default.removeItem(at: finalURL)
    guard let export = AVAssetExportSession(asset: composition, presetName: AVAssetExportPresetHighestQuality) else {
        logIt("export session failed; copying video-only to final")
        try? FileManager.default.copyItem(at: videoURL, to: finalURL)
        return
    }
    export.outputURL = finalURL
    export.outputFileType = .mp4
    export.shouldOptimizeForNetworkUse = true

    let done = DispatchSemaphore(value: 0)
    export.exportAsynchronously { done.signal() }
    done.wait()
    if export.status == .completed {
        logIt("muxed mp4 written: \(finalURL.path) status=\(export.status.rawValue)")
    } else {
        logIt("mux failed status=\(export.status.rawValue) err=\(String(describing: export.error)); falling back to video-only")
        try? FileManager.default.copyItem(at: videoURL, to: finalURL)
    }
}

func writeMp4(frames: [CGImage], width: Int, height: Int, fps: Int32, audioPath: String?, to outURL: URL) {
    let tmpVideoURL = outURL.deletingPathExtension().appendingPathExtension("video-only.mp4")
    writeVideoOnlyMp4(frames: frames, width: width, height: height, fps: fps, to: tmpVideoURL)
    if let ap = audioPath {
        muxAudioIntoVideo(videoURL: tmpVideoURL, audioURL: URL(fileURLWithPath: ap), to: outURL)
        try? FileManager.default.removeItem(at: tmpVideoURL)
    } else {
        try? FileManager.default.moveItem(at: tmpVideoURL, to: outURL)
    }
}

// MARK: - generate

func cmdGenerate(_ facePath: String, _ audioPath: String, _ outPath: String) {
    logIt("loading Wav2Lip…")
    guard let model = try? MLModel(contentsOf: URL(fileURLWithPath: "\(NAPSTER_RES)/Wav2LipOriginal.mlmodelc")) else { die("model load") }

    logIt("loading + cropping face…")
    guard let src = loadCGImage(facePath) else { die("face image load") }
    let (face96, faceRect) = cropFace96(src)
    let mask96 = maskBottomHalf(face96)
    guard let facePB = ciToPixelBuffer(face96, width: 96, height: 96) else { die("face → pb") }
    guard let maskPB = ciToPixelBuffer(mask96, width: 96, height: 96) else { die("mask → pb") }

    logIt("decoding audio…")
    let pcm = decodeAudio(audioPath)
    logIt("computing mel-spectrogram…")
    let mels = computeMelSpectrogram(audio: pcm)
    if mels.count < MEL_FRAMES_PER_INFERENCE {
        die("audio too short — need ≥\(MEL_FRAMES_PER_INFERENCE) mel frames, got \(mels.count)")
    }

    let melsPerVideoFrame: Double = SAMPLE_RATE / Double(HOP_SIZE) / Double(FPS)
    let videoFrameCount = max(1, Int(Double(mels.count) / melsPerVideoFrame))
    logIt("generating \(videoFrameCount) video frames @ \(FPS) fps  (mels/frame=\(String(format: "%.2f", melsPerVideoFrame)))")

    let ctx = CIContext()
    let srcCI = CIImage(cgImage: src)
    var frames: [CGImage] = []
    frames.reserveCapacity(videoFrameCount)

    let h = CGFloat(src.height)

    // Build a feathered radial alpha mask the size of the face rect so the
    // generated 96×96 patch blends smoothly into the surrounding skin instead
    // of leaving a visible diagonal seam.
    let maskW = max(1, Int(faceRect.width)), maskH = max(1, Int(faceRect.height))
    let gradient = CIFilter(name: "CIRadialGradient")!
    gradient.setValue(CIVector(x: CGFloat(maskW) / 2, y: CGFloat(maskH) / 2), forKey: "inputCenter")
    gradient.setValue(CGFloat(maskW) / 2 * 0.6, forKey: "inputRadius0")
    gradient.setValue(CGFloat(maskW) / 2 * 0.98, forKey: "inputRadius1")
    gradient.setValue(CIColor(red: 1, green: 1, blue: 1, alpha: 1), forKey: "inputColor0")
    gradient.setValue(CIColor(red: 1, green: 1, blue: 1, alpha: 0), forKey: "inputColor1")
    let blendMask = gradient.outputImage!.cropped(to: CGRect(x: 0, y: 0, width: maskW, height: maskH))

    let t0 = Date()
    for vf in 0..<videoFrameCount {
        let center = Int(Double(vf) * melsPerVideoFrame)
        let half = MEL_FRAMES_PER_INFERENCE / 2
        var chunk: [[Float]] = []
        for t in -half..<half {
            let idx = max(0, min(mels.count - 1, center + t))
            chunk.append(mels[idx])
        }
        let melArr = makeMelArray(chunk)
        guard let outFace96 = runInference(model: model, face: facePB, mask: maskPB, mels: melArr) else {
            if let cg = ctx.createCGImage(srcCI, from: srcCI.extent) { frames.append(cg) }
            continue
        }
        // Composite generated 96×96 face back into the source image at faceRect
        // using a feathered radial alpha mask so the seam disappears.
        let scale = faceRect.width / 96
        let scaled = outFace96.transformed(by: .init(scaleX: scale, y: scale))
        let dx = faceRect.minX - scaled.extent.minX
        let dy = (h - faceRect.maxY) - scaled.extent.minY
        let placed = scaled.transformed(by: .init(translationX: dx, y: dy))
        // Position the alpha mask at the same place.
        let maskPlaced = blendMask.transformed(by: .init(translationX: faceRect.minX, y: h - faceRect.maxY))
        // Blend with mask: result = src * (1 - mask) + placed * mask
        let blend = CIFilter(name: "CIBlendWithAlphaMask")!
        blend.setValue(placed, forKey: kCIInputImageKey)
        blend.setValue(srcCI, forKey: kCIInputBackgroundImageKey)
        blend.setValue(maskPlaced, forKey: kCIInputMaskImageKey)
        let composited = (blend.outputImage ?? placed.composited(over: srcCI))
        if let cg = ctx.createCGImage(composited, from: srcCI.extent) {
            frames.append(cg)
        }
        if vf % 25 == 0 {
            logIt("  inference \(vf)/\(videoFrameCount)  elapsed=\(String(format: "%.1f", -t0.timeIntervalSinceNow))s")
        }
    }

    logIt("encoding mp4 + muxing audio… (\(frames.count) frames)")
    writeMp4(frames: frames, width: src.width, height: src.height, fps: FPS, audioPath: audioPath, to: URL(fileURLWithPath: outPath))
    logIt("done in \(String(format: "%.1f", -t0.timeIntervalSinceNow))s")
}

// MARK: - simpler commands

func cmdInspect() {
    for name in ["Wav2LipOriginal.mlmodelc", "s3fdFP_720_1024.mlmodelc"] {
        let url = URL(fileURLWithPath: "\(NAPSTER_RES)/\(name)")
        do {
            let m = try MLModel(contentsOf: url)
            print("==== \(name) ====")
            for (k, f) in m.modelDescription.inputDescriptionsByName {
                print("  in  \(k): img=\(f.imageConstraint?.pixelsWide ?? -1)x\(f.imageConstraint?.pixelsHigh ?? -1) arr=\(String(describing: f.multiArrayConstraint?.shape))")
            }
            for (k, f) in m.modelDescription.outputDescriptionsByName {
                print("  out \(k): img=\(f.imageConstraint?.pixelsWide ?? -1)x\(f.imageConstraint?.pixelsHigh ?? -1)")
            }
        } catch { print("FAILED \(name): \(error)") }
    }
}

func cmdExtractFace(_ videoPath: String, _ outPath: String) {
    let asset = AVURLAsset(url: URL(fileURLWithPath: videoPath))
    let gen = AVAssetImageGenerator(asset: asset)
    gen.appliesPreferredTrackTransform = true
    let time = CMTime(seconds: 2.0, preferredTimescale: 600)
    do {
        let cg = try gen.copyCGImage(at: time, actualTime: nil)
        let data = CIContext().jpegRepresentation(of: CIImage(cgImage: cg), colorSpace: CGColorSpaceCreateDeviceRGB())!
        try data.write(to: URL(fileURLWithPath: outPath))
        print("wrote frame \(cg.width)x\(cg.height) → \(outPath) (\(data.count) bytes)")
    } catch { die("extract-face: \(error)") }
}

// MARK: - main

let args = CommandLine.arguments
guard args.count >= 2 else {
    print("usage: wav2lip-cli <inspect|extract-face|generate>")
    print("  generate <face.jpg> <audio.mp3> <out.mp4>")
    exit(1)
}
switch args[1] {
case "inspect": cmdInspect()
case "extract-face":
    if args.count < 4 { die("extract-face <video.mp4> <out.jpg>") }
    cmdExtractFace(args[2], args[3])
case "generate":
    if args.count < 5 { die("generate <face.jpg> <audio.mp3> <out.mp4>") }
    cmdGenerate(args[2], args[3], args[4])
default: die("unknown: \(args[1])")
}
