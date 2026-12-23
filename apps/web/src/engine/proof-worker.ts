import { openPrintFile, proveFile, type FileProof } from '@u1-hush/core';

declare const self: DedicatedWorkerGlobalScope;

export interface ProofQuestion {
  /** The file as sliced. */
  sliced: Blob;
  plate: string;
  /** The quiet plate as plain G-code. */
  quiet: Blob;
  quietLayers: boolean[];
}
export type ProofAnswer = { proof: FileProof } | { problem: string };

const bytesOf = async (blob: Blob): Promise<Uint8Array> => new Uint8Array(await blob.arrayBuffer());

async function prove({ sliced, plate, quiet, quietLayers }: ProofQuestion): Promise<FileProof> {
  const { kind, plates } = openPrintFile(await bytesOf(sliced), plate);
  const found = kind === 'gcode' ? plates[0] : plates.find(({ name }) => name === plate);
  if (!found) throw new Error(`The sliced file has no plate named "${plate}".`);
  return proveFile(found.gcode, await bytesOf(quiet), quietLayers);
}

self.onmessage = ({ data }: MessageEvent<ProofQuestion>) => {
  const answer = (said: ProofAnswer): void => self.postMessage(said);
  prove(data).then(
    (proof) => answer({ proof }),
    (error: unknown) => answer({ problem: error instanceof Error ? error.message : String(error) }),
  );
};
