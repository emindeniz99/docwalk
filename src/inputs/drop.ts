import { isDocumentName } from "./load";

export interface Drop {
  /** The one that is opened, or refused: the first file docwalk reads, else the first. */
  file: File;
  /** Whether other files came with it, which are left unopened. */
  others: boolean;
}

/** What a drop holds; null for dragged text or a link. */
export function readDrop(data: DataTransfer): Drop | null {
  const files = [...data.files];
  const file = files.find((f) => isDocumentName(f.name)) ?? files[0];
  return file ? { file, others: files.length > 1 } : null;
}
