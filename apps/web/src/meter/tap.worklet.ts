// The site's content security policy refuses audio-thread code from a Blob address, so the
// meter's tap is bundled as a file of the site's own origin and loaded from there.
import { installMeterTap, METER_CHUNK_SAMPLES, METER_WORKLET_NAME } from '@u1-hush/acoustics/tap';

installMeterTap(METER_WORKLET_NAME, METER_CHUNK_SAMPLES);
