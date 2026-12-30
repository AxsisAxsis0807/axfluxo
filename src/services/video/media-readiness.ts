/** Wait for a media state across browser event differences and dropped notifications. */
export function waitForMediaState(
  media: HTMLMediaElement,
  ready: () => boolean,
  signal: AbortSignal | undefined,
  begin: () => void,
  timeoutMessage: string,
  errorMessage: string,
) {
  signal?.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const events = ["loadedmetadata", "durationchange", "loadeddata", "canplay", "seeked"];
    const settle = (error?: unknown) => {
      clearTimeout(timeout);
      clearInterval(poll);
      for (const event of events) media.removeEventListener(event, check);
      media.removeEventListener("error", failed);
      signal?.removeEventListener("abort", cancelled);
      if (error === undefined) resolve();
      else reject(error);
    };
    const failed = () => settle(Error(errorMessage));
    const cancelled = () => settle(signal?.reason);
    const check = () => {
      if (media.error) failed();
      else if (ready()) settle();
    };
    const timeout = setTimeout(() => settle(Error(timeoutMessage)), 30_000);
    const poll = setInterval(check, 100);
    for (const event of events) media.addEventListener(event, check);
    media.addEventListener("error", failed);
    signal?.addEventListener("abort", cancelled, { once: true });
    try {
      begin();
      check();
    } catch (error) {
      settle(error);
    }
  });
}
