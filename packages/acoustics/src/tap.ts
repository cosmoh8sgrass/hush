/**
 * The audio-thread half of capture: an AudioWorklet processor that batches
 * samples and stamps each batch with the wall clock. The stamp is taken here,
 * not on the main thread, so a busy page does not look like a gap in the audio.
 *
 * The same code reaches the browser in one of two ways:
 *  - as a module of the page's own origin that calls `installMeterTap`
 *    (`MeterOptions.workletUrl`), for pages whose content security policy
 *    forbids scripts from blob: URLs;
 *  - as text loaded from a Blob (`METER_WORKLET_SOURCE`), so the package also
 *    works without a bundler rule for worklet files.
 *
 * This file imports nothing, because a worklet entry that imports it must not
 * drag the rest of the package onto the audio thread.
 */

export const METER_WORKLET_NAME = 'hush-meter-tap';
/** Samples per message from the audio thread: about 43 ms at 48 kHz, a third of a fast frame. */
export const METER_CHUNK_SAMPLES = 2048;

interface TapPort {
  onmessage: ((event: { data: unknown }) => void) | null;
  postMessage(message: unknown, transfer: Transferable[]): void;
}

// Globals of AudioWorkletGlobalScope. Declared here because the DOM typings describe the main thread only.
declare const AudioWorkletProcessor: { new (): { readonly port: TapPort } };
declare function registerProcessor(name: string, processor: unknown): void;

/**
 * Registers the tap. Call it only on the audio thread.
 *
 * It must use nothing but its arguments and the worklet globals: its source
 * text is what `METER_WORKLET_SOURCE` ships, and text carries no closure.
 */
export function installMeterTap(name: string, chunkSamples: number): void {
  class HushMeterTap extends AudioWorkletProcessor {
    // Declared without initialisers so that no build setting can turn them into calls to a helper outside this function.
    private declare buffer: Float32Array;
    private declare fill: number;
    private declare stopped: boolean;

    constructor() {
      super();
      this.buffer = new Float32Array(chunkSamples);
      this.fill = 0;
      this.stopped = false;
      this.port.onmessage = (event) => {
        if (event.data === 'stop') this.stopped = true;
      };
    }

    process(inputs: Float32Array[][]): boolean {
      if (this.stopped) return false;
      const channel = inputs[0] && inputs[0][0];
      if (!channel) return true;
      let pos = 0;
      while (pos < channel.length) {
        const take = Math.min(channel.length - pos, this.buffer.length - this.fill);
        this.buffer.set(channel.subarray(pos, pos + take), this.fill);
        this.fill += take;
        pos += take;
        if (this.fill === this.buffer.length) {
          const full = this.buffer;
          this.port.postMessage({ samples: full, wallMs: Date.now() }, [full.buffer]);
          // Not full.length: transferring the buffer has just emptied that array.
          this.buffer = new Float32Array(chunkSamples);
          this.fill = 0;
        }
      }
      return true;
    }
  }
  registerProcessor(name, HushMeterTap);
}

/** The tap as the text of a worklet module. Exported so the tests can run it; a page has no reason to use it directly. */
export const METER_WORKLET_SOURCE = `(${installMeterTap.toString()})(${JSON.stringify(METER_WORKLET_NAME)}, ${METER_CHUNK_SAMPLES});`;
