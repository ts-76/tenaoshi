import { expect, test, vi } from 'vite-plus/test';
import { captureBoard } from '../../packages/overlay/src/react-editor/preview-sharing.js';

test('late region preparation never crops a stopped stream during the next capture', async () => {
  vi.useFakeTimers();
  try {
    const first = Promise.withResolvers<object>();
    const next = Promise.withResolvers<object>();
    const fromElement = vi
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(next.promise);
    const track = () => ({
      getSettings: () => ({ displaySurface: 'browser' }),
      cropTo: vi.fn(),
      stop: vi.fn(),
    });
    const stale = track(),
      live = track();
    live.cropTo.mockRejectedValue(new Error('retry reached crop'));
    const stream = (t: ReturnType<typeof track>) => ({
      getVideoTracks: () => [t],
      getTracks: () => [t],
    });
    const getDisplayMedia = vi
      .fn()
      .mockResolvedValueOnce(stream(stale))
      .mockResolvedValueOnce(stream(live));
    vi.stubGlobal('window', { CropTarget: { fromElement } });
    vi.stubGlobal('navigator', { mediaDevices: { getDisplayMedia } });
    const frame = {} as HTMLIFrameElement;
    const timeout = expect(captureBoard(frame)).rejects.toThrow(
      'timed out while preparing the capture region',
    );
    await vi.advanceTimersByTimeAsync(8000);
    await timeout;
    expect(stale.stop).toHaveBeenCalledOnce();
    const retry = expect(captureBoard(frame)).rejects.toThrow('retry reached crop');
    await vi.advanceTimersByTimeAsync(0);
    first.resolve({});
    const region = {};
    next.resolve(region);
    await retry;
    expect(stale.cropTo).not.toHaveBeenCalled();
    expect(live.cropTo).toHaveBeenCalledWith(region);
    expect(live.stop).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
