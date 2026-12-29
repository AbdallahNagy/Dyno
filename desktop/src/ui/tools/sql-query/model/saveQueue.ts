import type { TextFile } from "../../../platform/desktopBridge";

export interface SaveActions {
  /** Writes to a file and gives back its new version. */
  write(file: TextFile, text: string): Promise<string>;
  /** Asks for a file and writes to it. Null when the user cancels. */
  saveAs(text: string): Promise<TextFile | null>;
  /** The query now is this file, which holds this text. */
  onSaved(file: TextFile, text: string): void;
  /** Save as… wrote to this file, whatever it held before. */
  onReplaced(file: TextFile): void;
}

/** A file that the query has, had, or gets once a Save as… is done. */
interface Place {
  /** Null until the user picks one. */
  file: TextFile | null;
  /** Of two places, the query has the one with the higher number. */
  order: number;
  /** Its saves so far. */
  last: Promise<unknown>;
}

const newPlace = (file: TextFile | null, order: number): Place => ({ file, order, last: Promise.resolve() });

/**
 * The saves of one query. A slow drive can keep them waiting while the user types on, saves again, picks another file
 * or closes the query, so each save belongs to a place from the moment it is asked for:
 *
 * - Saves of one place run in order. Each has the version that the one before it left.
 * - Save as… starts a new place and waits for nothing, because it is the way out when a drive does not answer. What is
 *   asked for after it goes there too, or to the place before it when the user cancels or it fails.
 * - A save that ends late changes its file, but no longer the query, when the query has a newer place.
 */
export class SaveQueue {
  private shown: Place;
  private next: Promise<Place>;
  private places = 0;
  /** The place that the SQL in the editor started with. */
  private firstOfSql = 0;
  /** The newest place that wrote to each file. */
  private readonly newest = new Map<string, number>();
  private readonly actions: SaveActions;

  constructor(file: TextFile | null, actions: SaveActions) {
    this.actions = actions;
    this.shown = newPlace(file, 0);
    this.next = Promise.resolve(this.shown);
  }

  /**
   * Gives back the file, or null when nothing was written because the user did not want it. `wanted` is asked when it is
   * this save's turn.
   */
  async save(text: string, wanted: () => boolean = () => true): Promise<TextFile | null> {
    const place = await this.next;
    const turn = place.last.then(() => (wanted() ? this.write(place, text) : null));
    place.last = turn.catch(() => undefined);
    return turn;
  }

  saveAs(text: string): Promise<TextFile | null> {
    const before = this.next;
    const place = newPlace(null, ++this.places);
    const saving = this.ask(place, text);
    this.next = saving.then((file) => (file ? place : before), () => before);
    return saving;
  }

  /** The query shows other SQL: that of a file, or of none. Saves that still run go to where they belong. */
  startOver(opened: TextFile | null): void {
    const file = opened && { id: opened.id, name: opened.name, version: opened.version };
    if (file && this.shown.file?.id === file.id) {
      this.shown.file = file;
      return;
    }
    this.shown = newPlace(file, ++this.places);
    this.firstOfSql = this.shown.order;
    this.next = Promise.resolve(this.shown);
  }

  private async ask(place: Place, text: string): Promise<TextFile | null> {
    const file = await this.actions.saveAs(text);
    if (!file) return null;
    place.file = file;
    this.actions.onReplaced(file);
    this.done(place, file, text);
    return file;
  }

  private async write(place: Place, text: string): Promise<TextFile | null> {
    if (!place.file) {
      // Another save of this query failed or was cancelled, or this would have a file. A Save as… that was asked for
      // since may have put newer text in a file. Asking for a second one would only confuse.
      let now: Place;
      let last: Promise<Place>;
      do {
        last = this.next;
        now = await last;
      } while (last !== this.next);
      return now !== place && place.order >= this.firstOfSql ? now.file : this.ask(place, text);
    }
    if (this.isOutdated(place, place.file)) return place.file;
    try {
      const file = { ...place.file, version: await this.actions.write(place.file, text) };
      place.file = file;
      this.done(place, file, text);
      return file;
    } catch (error) {
      if (this.isOutdated(place, place.file)) return place.file;
      throw error;
    }
  }

  /** Whether a later Save as… to the same file already put newer text there. */
  private isOutdated(place: Place, file: TextFile): boolean {
    return place.order < (this.newest.get(file.id) ?? 0);
  }

  private done(place: Place, file: TextFile, text: string): void {
    this.newest.set(file.id, Math.max(place.order, this.newest.get(file.id) ?? 0));
    if (place.order < this.shown.order) return;
    this.shown = place;
    this.actions.onSaved(file, text);
  }
}
