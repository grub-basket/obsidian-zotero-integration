import { Notice } from 'obsidian';

import { getCurrentWindow } from '../helpers';
import { CitationFormat, DatabaseWithPort } from '../types';
import { LoadingModal } from './LoadingModal';
import { defaultHeaders, getPort } from './helpers';
import { getBibFromCiteKeys } from './jsonRPC';
import { ZQueue } from './queue';
import {
  ZOTERO_PICKER_TIMEOUT_MS,
  ZoteroTimeoutError,
  zoteroRequest,
} from './request';

export function getCiteKeyFromAny(item: any): CiteKey | null {
  if (!item) return null;

  // Zotero/BBT spell the citation key differently depending on which endpoint
  // and translator produced the item:
  //
  //   citekey        - BBT JSON-RPC (item.search, item.citationkey)
  //   citationKey    - Zotero 8+ native citation key field
  //   citation-key   - Better CSL JSON translator (used by the CAYW picker)
  //
  // Only the first two used to be checked here, so every item coming back from
  // the picker resolved to null and the import stopped without saying why.
  const key = item.citekey || item.citationKey || item['citation-key'];

  if (!key) return null;

  return {
    key,
    library: item.libraryID,
  };
}

let cachedIsRunning = false;
let lastCheck = 0;

export async function isZoteroRunning(
  database: DatabaseWithPort,
  silent?: boolean
) {
  if (cachedIsRunning && Date.now() - lastCheck < 1000 * 30) {
    return cachedIsRunning;
  }

  let modal: LoadingModal;
  if (!silent) {
    modal = new LoadingModal(app, 'Fetching data from Zotero...');
    modal.open();
  }
  const qid = Symbol();
  try {
    await ZQueue.wait(qid);
    const res = await zoteroRequest({
      method: 'GET',
      url: `http://127.0.0.1:${getPort(
        database.database,
        database.port
      )}/better-bibtex/cayw?probe=true`,
      headers: defaultHeaders,
    });

    modal?.close();
    cachedIsRunning = res === 'ready';
    lastCheck = Date.now();
    ZQueue.end(qid);
    return cachedIsRunning;
  } catch (e) {
    modal?.close();

    // A timeout and a refused connection are different problems and need
    // different advice. Telling someone to check Zotero is running is useless
    // when it is running and simply not answering.
    const message =
      e instanceof ZoteroTimeoutError
        ? e.message
        : 'Cannot connect to Zotero. Please ensure it is running and the Better BibTeX plugin is installed';

    !silent && new Notice(message, 10000);
    ZQueue.end(qid);
    return false;
  }
}

function getQueryParams(format: CitationFormat) {
  switch (format.format) {
    case 'formatted-bibliography':
      return 'format=formatted-bibliography';
    case 'formatted-citation':
      return `format=formatted-citation${
        format.cslStyle ? `&style=${format.cslStyle}` : ''
      }`;
    case 'pandoc':
      return `format=pandoc${format.brackets ? '&brackets=true' : ''}`;
    case 'latex':
      return `format=latex&command=${format.command || 'cite'}`;
    case 'biblatex':
      return `format=biblatex&command=${format.command || 'autocite'}`;
  }
}

export async function getCAYW(
  format: CitationFormat,
  database: DatabaseWithPort
) {
  const win = getCurrentWindow();
  if (!(await isZoteroRunning(database))) {
    return null;
  }

  const modal = new LoadingModal(app, 'Awaiting item selection from Zotero...');
  modal.open();

  const qid = Symbol();
  try {
    if (format.format === 'formatted-bibliography') {
      modal.close();
      const citeKeys = await getCiteKeys(database);
      return await getBibFromCiteKeys(citeKeys, database, format.cslStyle);
    }

    await ZQueue.wait(qid);
    const res = await zoteroRequest(
      {
        method: 'GET',
        url: `http://127.0.0.1:${getPort(
          database.database,
          database.port
        )}/better-bibtex/cayw?${getQueryParams(format)}`,
        headers: defaultHeaders,
      },
      ZOTERO_PICKER_TIMEOUT_MS
    );

    win.show();
    modal.close();
    ZQueue.end(qid);
    return res;
  } catch (e) {
    win.show();
    console.error(e);
    modal.close();
    new Notice(`Error processing citation: ${e.message}`, 10000);
    ZQueue.end(qid);
    return null;
  }
}

export interface CiteKey {
  key: string;
  library: number;
}

/**
 * A citation as returned by Better BibTeX's `json` CAYW formatter.
 *
 * Unlike the Better CSL JSON translator, this carries the citation key
 * directly, so it does not depend on the translator emitting a `citation-key`
 * field, and it reports `itemType` so standalone notes can be told apart from
 * regular items.
 */
export interface CAYWPick {
  id: number;
  citationKey: string;
  itemType?: string;
  title?: string;
  note?: string;
  uri?: string;
  item?: any;
}

/**
 * Whether Better BibTeX understands the `json` CAYW formatter.
 *
 * BBT resolves the formatter *after* the picker closes, so an unsupported
 * formatter costs the user a pick before it errors. We remember the answer so
 * that only ever happens once per session instead of on every citation.
 */
let supportsJSONFormatter: boolean | null = null;

export async function getCAYWPicks(
  database: DatabaseWithPort
): Promise<CAYWPick[] | null> {
  if (supportsJSONFormatter === false) return null;

  // Returns [] rather than null: null means "fall back to the legacy path",
  // but if Zotero is not reachable the legacy path cannot work either, and
  // falling through only probes again and shows a second identical notice.
  if (!(await isZoteroRunning(database))) return [];

  const win = getCurrentWindow();
  const modal = new LoadingModal(app, 'Awaiting item selection from Zotero...');
  modal.open();

  const qid = Symbol();
  try {
    await ZQueue.wait(qid);
    const res = await zoteroRequest(
      {
        method: 'GET',
        url: `http://127.0.0.1:${getPort(
          database.database,
          database.port
        )}/better-bibtex/cayw?format=json`,
        headers: defaultHeaders,
      },
      ZOTERO_PICKER_TIMEOUT_MS
    );

    win.show();
    modal.close();
    ZQueue.end(qid);

    const parsed = res ? JSON.parse(res) : [];
    if (!Array.isArray(parsed)) throw new Error('Unexpected CAYW response');

    supportsJSONFormatter = true;
    return parsed as CAYWPick[];
  } catch (e) {
    win.show();
    modal.close();
    ZQueue.end(qid);

    // Older Better BibTeX builds have no `json` formatter and answer with a
    // 500. Fall back for this pick and skip straight to the legacy path from
    // here on.
    console.error('Zotero Integration: CAYW json formatter unavailable', e);
    supportsJSONFormatter = false;

    // The pick the user just made is lost, and the caller is about to reopen
    // the picker. Say so, otherwise it just looks broken.
    new Notice(
      'This version of Better BibTeX does not support the newer citation endpoint. Falling back. Please select the item again. Updating Better BibTeX will avoid this.',
      10000
    );

    return null;
  }
}

export async function getCiteKeys(
  database: DatabaseWithPort
): Promise<CiteKey[]> {
  const picks = await getCAYWPicks(database);

  if (picks) {
    // Standalone notes have no citation key of their own, so they cannot be
    // cited. Drop them rather than reporting them as missing keys.
    const items = picks.filter((p) => p.itemType !== 'note');

    const citeKeys = items
      .filter((p) => p.citationKey)
      .map((p) => ({
        key: p.citationKey,
        // Fall back to the user library when the serialized item carries no
        // libraryID; passing undefined downstream yields an empty note.
        library: p.item?.libraryID ?? 1,
      }));

    if (items.length && !citeKeys.length) {
      console.error('Zotero Integration: picks carried no citation key', picks);
      new Notice(
        'No citation key found on the selected item(s). In Zotero, right-click the item(s) → Better BibTeX → "Regenerate BibTeX key", then try again.',
        10000
      );
    }

    return citeKeys;
  }

  return getCiteKeysLegacy(database);
}

/**
 * Pre-`json`-formatter path: pick via the Better CSL JSON translator and read
 * the citation key back off the exported items.
 */
async function getCiteKeysLegacy(
  database: DatabaseWithPort
): Promise<CiteKey[]> {
  try {
    const json = await getCAYWJSON(database);

    if (!json) return [];

    const citeKeys = json
      .map((e: any) => {
        return getCiteKeyFromAny(e);
      })
      .filter((e: any) => !!e);

    // Picking nothing is a cancel, and cancelling should stay quiet. But if
    // items *were* picked and none of them yielded a citation key, that is a
    // real problem the user can act on — usually an item whose Better BibTeX
    // key was never generated. Saying nothing here is what made the plugin look
    // like it was doing nothing at all.
    if (json.length && !citeKeys.length) {
      console.error(
        'Zotero Integration: no citation key on picked items',
        json
      );
      new Notice(
        'No citation key found on the selected item(s). In Zotero, right-click the item(s) → Better BibTeX → "Regenerate BibTeX key", then try again.',
        10000
      );
      return [];
    }

    return citeKeys;
  } catch (e) {
    console.error(e);
    new Notice(`Error retrieving cite key: ${e.message}`, 10000);
    return [];
  }
}

export async function getCAYWJSON(database: DatabaseWithPort) {
  const win = getCurrentWindow();
  if (!(await isZoteroRunning(database))) {
    return null;
  }

  const modal = new LoadingModal(app, 'Awaiting item selection from Zotero...');
  modal.open();

  const qid = Symbol();
  try {
    await ZQueue.wait(qid);
    const res = await zoteroRequest(
      {
        method: 'GET',
        url: `http://127.0.0.1:${getPort(
          database.database,
          database.port
        )}/better-bibtex/cayw?format=translate&translator=36a3b0b5-bad0-4a04-b79b-441c7cef77db&exportNotes=false`,
        headers: defaultHeaders,
      },
      ZOTERO_PICKER_TIMEOUT_MS
    );

    win.show();

    modal.close();
    ZQueue.end(qid);
    if (res) {
      return JSON.parse(res).items || [];
    } else {
      return null;
    }
  } catch (e) {
    win.show();
    console.error(e);
    modal.close();
    new Notice(`Error retrieving cite key: ${e.message}`, 10000);
    ZQueue.end(qid);
    return null;
  }
}
