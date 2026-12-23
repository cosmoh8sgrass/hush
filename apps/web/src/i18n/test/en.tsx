import type { ReactNode } from 'react';
import type { SamplePrint } from '../../pages/tool/samples';
import type { LinkTo } from '../en';

interface TestPrintWords {
  title: string;
  /** What the meter can say after it. */
  answers: string;
  /** How much filament it takes, and where it goes. */
  needs: (grams: number) => string;
}

/** The page with the test prints. */
export const en = {
  title: 'Have a U1? Measure it.',
  lede: 'Nobody has measured how much quieter Hush makes a real U1. These prints switch between normal and quiet on their own, and your phone hears the difference. You need a phone, a little PLA and a quiet room.',

  pick: 'Pick a test print',
  prints: {
    one: { title: 'One colour', answers: 'How much quieter is Night?', needs: (grams) => `${grams} g of PLA in toolhead 1` },
    four: { title: 'Four colours, with tool changes', answers: 'How much quieter is Night, tool changes included?', needs: (grams) => `${grams} g of PLA spread over all four toolheads` },
    levels: { title: 'All three levels', answers: 'Is Evening enough, or do I need Night or Silent?', needs: (grams) => `${grams} g of PLA in toolhead 1` },
  } as Record<SamplePrint['id'], TestPrintWords>,
  about: (duration: string) => `About ${duration}, heating included`,
  failed: 'The test print could not be made.',

  file: {
    title: 'Get the file onto the printer',
    download: 'Download the test print',
    making: 'Making the file',
    text: "Sliced with Snapmaker Orca's stock U1 profile: 0.4 mm nozzle, PLA, textured PEI plate. Open the printer's address in a browser (Fluidd) and upload the file there. Do not press start yet.",
  },
  meter: {
    title: 'Open the meter on your phone',
    scan: (blocks: number | null) =>
      `Scan the code. It carries this print's schedule${blocks === null ? '' : `, ${blocks} blocks,`} so the meter knows when the print is quiet. Put the phone about 1 m from the printer, not on the same table, and follow the steps on its screen.`,
    here: (link: LinkTo): ReactNode => <>{link('Or open the meter here')}, if you are reading this on the phone.</>,
    code: 'QR code that opens the noise meter for this test print',
  },
  start: {
    title: 'Start the print on the touchscreen',
    text: 'The printer heats up and draws one straight line along the front of the plate. When it moves on and starts the first layer, tap once on the phone. Then leave the room alone until the print is done.',
    colours: (forum: LinkTo): ReactNode => <>Start it on the touchscreen, not in Fluidd, so the printer {forum('matches your filaments')}.</>,
  },
  post: {
    title: 'Post what it says',
    difference: 'The meter shows quiet minus normal in dB with its margin, or says there is no clear difference.',
    levels: 'The meter shows how much each level takes off, with its margin, and which one is enough.',
    how: (form: LinkTo): ReactNode => (
      <>
        Every answer helps. Tap <strong>Copy result</strong> and paste it into a {form('result form on GitHub')}. No sound leaves the phone.
      </>
    ),
  },
  before: {
    title: 'Before you print',
    text: "This file was accepted by Snapmaker's own firmware code on a PC, but nobody has printed it on a real U1 yet. Stay near the printer for the first layers, as with any new file. If you stop it part-way, restart the printer before the next print: it keeps the quiet limits until then.",
  },
  own: (quiet: LinkTo): ReactNode => <>Rather use a print you need anyway? Turn on A/B test mode under {quiet('Quiet a file')}. It needs 40 layers and about 20 minutes or more.</>,
};

export type TestTexts = typeof en;
