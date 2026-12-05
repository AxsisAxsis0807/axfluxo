# V4 candidate port / release blocked

Version 2 showcase recipes use the reconstructed V4 response. Existing version 1 and legacy short recipes retain their original renderer and job order. All Versions and FNF render/encode paths are unchanged.

Reference: approved AxFluxo_BROS_Spectrum_V4_1080p60.mp4, 600 frames, 1080×1920. The original Python generation script is not available in the current environment. Constants were recovered from the development record and cover response was checked against the original artwork and decoded AAC of the approved MP4. At frame 0 the measured artwork gain was 0.2007 (formula 0.200992); at frame 30 measured 0.8303 (formula 0.8324), frame 120 measured 0.8424 (formula 0.8403), frame 300 measured 0.9250 (formula 0.9291). This is a gain proxy, not pixel equality.

Spectrum: 104 centers 350–2750 Hz inclusive, 2048 Hann FFT, stereo power, interpolated bins, 40/160 ms exponential attack/release. Exposure: 800-sample PCM block peak/RMS mix 0.7/0.3, 50/180 ms smoothing, fixed silence floor and saturating gain. Feature arrays remain bounded and independent of playback timing. Analysis uses the existing linear audio fade before FFT for V4 only. Portrait and landscape share the scene; side background remains static.

Known differences pending comparison: quantized features, browser Canvas resampling and antialiasing, reduced-resolution Gaussian halo, font fallback (Arimo not bundled), exact fade interpolation and non-integer durations, source PCM vs reference AAC. The V4 MP4 is the visual acceptance reference, not a claim that this port is exact. Do not merge until same-input production exports, pixel/timing comparison, independent audits, and physical iPhone acceptance are complete. No user media is committed.
