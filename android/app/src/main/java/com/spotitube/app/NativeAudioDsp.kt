package com.spotitube.app

import android.media.audiofx.BassBoost
import android.media.audiofx.Equalizer
import android.media.audiofx.LoudnessEnhancer
import org.json.JSONObject
import kotlin.math.abs
import kotlin.math.ln
import kotlin.math.roundToInt

/**
 * Native Android audio mastering controller attached to session 0 so EQ, Bass Boost,
 * and Loudness Normalization apply even when WebView falls back to YouTube IFrame
 * or CORS-restricted external streams.
 */
class NativeAudioDsp {

    private var equalizer: Equalizer? = null
    private var bassBoost: BassBoost? = null
    private var loudnessEnhancer: LoudnessEnhancer? = null
    private var lastAppliedJson: String = ""
    private var appliedSuccessfully: Boolean = false

    companion object {
        private val KIDDWAVE_BAND_FREQS_HZ = doubleArrayOf(60.0, 230.0, 910.0, 3600.0, 14000.0)
    }

    private fun ensureInitialized() {
        if (equalizer == null) {
            try {
                equalizer = Equalizer(0, 0)
            } catch (_: Exception) {
                equalizer = null
            }
        }
        if (bassBoost == null) {
            try {
                bassBoost = BassBoost(0, 0)
            } catch (_: Exception) {
                bassBoost = null
            }
        }
        if (loudnessEnhancer == null) {
            try {
                loudnessEnhancer = LoudnessEnhancer(0)
            } catch (_: Exception) {
                loudnessEnhancer = null
            }
        }
    }

    @Synchronized
    fun applySettingsJson(settingsJson: String) {
        if (settingsJson.isBlank() || settingsJson.length > 1024) {
            return
        }
        val hasEffectInstance = equalizer != null || bassBoost != null || loudnessEnhancer != null
        if (settingsJson == lastAppliedJson && appliedSuccessfully && hasEffectInstance) {
            return
        }

        val json = try {
            JSONObject(settingsJson)
        } catch (_: Exception) {
            return
        }

        val enableNativeDsp = json.optBoolean("enableNativeDsp", false)
        val normalizationEnabled = json.optBoolean("normalizationEnabled", false)
        val bandsArr = json.optJSONArray("bands")
        val targetDbs = DoubleArray(5) { idx ->
            if (bandsArr != null && idx < bandsArr.length()) {
                bandsArr.optDouble(idx, 0.0).coerceIn(-12.0, 12.0)
            } else {
                0.0
            }
        }

        if (!enableNativeDsp) {
            disableEffects()
            lastAppliedJson = settingsJson
            appliedSuccessfully = true
            return
        }

        ensureInitialized()
        var attachedAny = false

        val hasEqChange = targetDbs.any { abs(it) > 0.05 }
        try {
            equalizer?.let { eq ->
                if (hasEqChange) {
                    val range = eq.bandLevelRange
                    val minMb = range[0].toInt()
                    val maxMb = range[1].toInt()
                    val numBands = eq.numberOfBands.toInt()
                    for (b in 0 until numBands) {
                        val centerHz = (eq.getCenterFreq(b.toShort()) / 1000.0).coerceAtLeast(20.0)
                        val dbGain = interpolateDbForFrequency(centerHz, targetDbs).coerceIn(-9.0, 9.0)
                        val mb = (dbGain * 100.0).roundToInt().coerceIn(minMb, maxMb)
                        eq.setBandLevel(b.toShort(), mb.toShort())
                    }
                    eq.enabled = true
                } else {
                    eq.enabled = false
                }
                attachedAny = true
            }
        } catch (_: Exception) {
            // Safe ignore on OEM devices restricting session 0 Equalizer
        }

        try {
            bassBoost?.let { bb ->
                val lowDb = targetDbs[0]
                // Keep BassBoost off on Flat/mild curves and softly capped so speakers never buzz or drone
                if (bb.strengthSupported && lowDb > 2.0) {
                    val strength = (((lowDb - 2.0) / 10.0) * 220.0).roundToInt().coerceIn(0, 220)
                    bb.setStrength(strength.toShort())
                    bb.enabled = true
                } else {
                    bb.enabled = false
                }
                attachedAny = true
            }
        } catch (_: Exception) {
        }

        try {
            loudnessEnhancer?.let { le ->
                if (normalizationEnabled) {
                    // Subtle Spotify-style warmth (+0.9 dB) instead of harsh +3.8 dB clipping
                    le.setTargetGain(90)
                    le.enabled = true
                } else {
                    le.enabled = false
                }
                attachedAny = true
            }
        } catch (_: Exception) {
        }

        if (attachedAny) {
            lastAppliedJson = settingsJson
            appliedSuccessfully = true
        } else {
            appliedSuccessfully = false
        }
    }

    private fun interpolateDbForFrequency(freqHz: Double, bandDbs: DoubleArray): Double {
        val logF = ln(freqHz.coerceAtLeast(20.0))
        if (freqHz <= KIDDWAVE_BAND_FREQS_HZ.first()) return bandDbs[0]
        if (freqHz >= KIDDWAVE_BAND_FREQS_HZ.last()) return bandDbs[4]

        for (i in 0 until KIDDWAVE_BAND_FREQS_HZ.size - 1) {
            val f0 = KIDDWAVE_BAND_FREQS_HZ[i]
            val f1 = KIDDWAVE_BAND_FREQS_HZ[i + 1]
            if (freqHz in f0..f1) {
                val t = (logF - ln(f0)) / (ln(f1) - ln(f0))
                return bandDbs[i] + (bandDbs[i + 1] - bandDbs[i]) * t
            }
        }
        return 0.0
    }

    private fun disableEffects() {
        try {
            equalizer?.enabled = false
        } catch (_: Exception) {
        }
        try {
            bassBoost?.enabled = false
        } catch (_: Exception) {
        }
        try {
            loudnessEnhancer?.enabled = false
        } catch (_: Exception) {
        }
    }

    @Synchronized
    fun release() {
        try {
            equalizer?.release()
        } catch (_: Exception) {
        } finally {
            equalizer = null
        }
        try {
            bassBoost?.release()
        } catch (_: Exception) {
        } finally {
            bassBoost = null
        }
        try {
            loudnessEnhancer?.release()
        } catch (_: Exception) {
        } finally {
            loudnessEnhancer = null
        }
    }
}
