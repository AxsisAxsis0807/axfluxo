"""Estimate periodic line geometry in a normalized 512px crop."""
import numpy as np

TOP, BOTTOM = 224, 276
LEFT, RIGHT = 32, 480
X = np.arange(LEFT, RIGHT) + .5
Y = np.arange(TOP, BOTTOM) + .5
PERIODS = np.arange(2.3, 8.01, .005)


def robust_noise(values):
    middle = np.median(values)
    return max(.1, 1.4826 * np.median(np.abs(values - middle)))


def spectral_geometry(frames):
    """Use independent temporal halves and a block-permuted spatial null."""
    unavailable = {"geometry": None, "reason": "insufficient periodic evidence"}
    if len(frames) < 12:
        return unavailable
    maps = []
    for half in np.array_split(frames, 2):
        active = np.zeros(half.shape[1:], dtype=np.float64)
        for offset in range(0, len(half)-1, 48):
            chunk = half[offset:offset+49].astype(np.float32)
            active += np.abs(np.diff(chunk, axis=0)).sum(axis=0)
        maps.append(active / (len(half)-1))
    activity = np.mean(maps, axis=0)
    columns = activity.sum(axis=0).astype(np.float64)
    columns -= np.convolve(columns, np.ones(21) / 21, "same")
    taper = np.hanning(len(X))
    design = np.exp(-2j * np.pi * X[None, :] / PERIODS[:, None]) * taper
    power = np.abs(design @ columns) ** 2
    best = int(power.argmax())
    period = PERIODS[best]
    rng = np.random.default_rng(59)
    blocks = columns.reshape(-1, 8)
    shuffled = np.stack([blocks[rng.permutation(len(blocks))].ravel() for _ in range(99)])
    null_max = np.max(np.abs(design @ shuffled.T) ** 2, axis=0)
    p_value = float((1 + np.count_nonzero(null_max >= power[best])) / 100)
    unavailable.update(null_p_value=p_value, search_px=[float(PERIODS[0]), float(PERIODS[-1])])
    if p_value > .02 or not power[best]:
        return unavailable
    wave = np.exp(-2j * np.pi * X / period)
    coefficients = np.array([wave @ (part.sum(axis=0) * taper) for part in maps])
    if abs(np.angle(coefficients[0] / coefficients[1])) > .45:
        unavailable["reason"] = "bar phase disagrees across temporal halves"
        return unavailable
    phase = -np.angle(coefficients.mean()) * period / (2 * np.pi) % period
    centers = phase + np.arange(np.ceil((X[1]-phase)/period), np.floor((X[-2]-phase)/period)+1)*period
    offsets = np.linspace(-period*.48, period*.48, 13)
    samples = np.interp((centers[:, None] + offsets).ravel(), X, activity.sum(axis=0)).reshape(-1, len(offsets))
    contrast = samples[:, 6] - (samples[:, 0] + samples[:, -1])/2
    floor = robust_noise(np.concatenate([contrast[:8], contrast[-8:]]))
    supported = contrast > max(floor * 4, contrast.max() * .11)
    strong = np.flatnonzero(np.convolve(supported, np.ones(7), "same") >= 5)
    if len(strong) < 15:
        unavailable["reason"] = "insufficient horizontal support"
        return unavailable
    first, last = strong[[0, -1]]
    while first > 0 and supported[first-1]:
        first -= 1
    while last+1 < len(centers) and supported[last+1]:
        last += 1
    centers = centers[first:last + 1]
    if np.mean(supported[first:last + 1]) < .65:
        unavailable["reason"] = "intermittent horizontal support"
        return unavailable
    # Subtract an off-phase profile, keeping broad glow out of the bar response.
    profiles = line_profiles(activity[None], centers, period)[0]
    vertical = np.maximum(0, np.median(profiles, axis=1))
    if not vertical.max():
        return unavailable
    # The vertical center of temporal modulation is only a baseline estimate.
    weights = np.maximum(0, vertical - vertical.max() * .18)
    line_y = np.average(Y, weights=weights)
    return {
        "geometry": {
            "period_px": float(period), "phase_px": float(phase), "baseline_px": float(line_y),
            "supported_centers": len(centers), "center_span_px": float(centers[-1] - centers[0]),
            "first_center_px": float(centers[0]), "last_center_px": float(centers[-1]),
        },
        "null_p_value": p_value,
        "search_px": unavailable["search_px"],
    }


def line_profiles(frames, centers, period):
    positions = np.array([centers, centers - period/2, centers + period/2]) - X[0]
    low = np.floor(positions).astype(int).clip(0, len(X)-2)
    frac = (positions-low).clip(0, 1)
    sampled = frames[..., low] * (1-frac) + frames[..., low+1] * frac
    return sampled[..., 0, :] - (sampled[..., 1, :] + sampled[..., 2, :])/2


def bar_extents(frames, geometry, clean=None):
    """Return measured extents, contrast and sample yield at each PTS.

    Without clean artwork, use temporal low-background line profiles. Those
    extents are visible modulation only. Static minimum height is unresolved.
    """
    if geometry is None:
        return np.full((len(frames), 4), np.nan)
    period = geometry["period_px"]
    centers = geometry["first_center_px"] + np.arange(geometry["supported_centers"]) * period
    if clean is not None:
        background_profile = line_profiles(clean, centers, period)
    else:
        sampled = frames[np.linspace(0, len(frames)-1, min(240, len(frames)), dtype=int)]
        background_profile = np.quantile(line_profiles(sampled, centers, period), .08, axis=0)
    batches = (extent_batch(frames[i:i+120], centers, period, geometry["baseline_px"], background_profile)
               for i in range(0, len(frames), 120))
    return np.concatenate(list(batches))


def extent_batch(frames, centers, period, baseline, background_profile):
    profiles = line_profiles(frames, centers, period) - background_profile
    search = np.flatnonzero(abs(Y-baseline) < 4)
    background = profiles[:, abs(Y-baseline) > 16]
    noise = 1.4826*np.median(abs(background-np.median(background, axis=1, keepdims=True)), axis=1)
    peak_index = search[profiles[:, search].argmax(axis=1)]
    peak = np.take_along_axis(profiles, peak_index[:, None], axis=1)[:, 0]
    above = profiles >= peak[:, None] * .5
    valid = (peak > np.maximum(1, 5*noise))
    result = np.full((len(frames), 4), np.nan)
    for f, bar in zip(*np.nonzero(valid)):
        py = peak_index[f, bar]
        hits = above[f, :, bar]
        above_end = np.flatnonzero(~hits[:py])
        below_end = np.flatnonzero(~hits[py+1:])
        if not len(above_end) or not len(below_end):
            valid[f, bar] = False
            continue
        lo, hi = above_end[-1], below_end[0]+py+1
        values = profiles[f, :, bar]
        half = peak[f, bar]/2
        start = lo + (half-values[lo])/(values[lo+1]-values[lo])
        end = hi - (half-values[hi])/(values[hi-1]-values[hi])
        # The estimate must cross the independently inferred baseline.
        if start+Y[0] > baseline+1 or end+Y[0] < baseline-1:
            valid[f, bar] = False
            continue
        peak[f, bar] = end-start
    for f, selected in enumerate(valid):
        if selected.any():
            heights = peak[f, selected]
            result[f] = np.median(heights), np.quantile(heights, .95), np.max(heights), selected.sum()
    return result
