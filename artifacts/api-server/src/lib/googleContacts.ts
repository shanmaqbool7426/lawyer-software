import { CaseModel, ClientModel } from "@workspace/db";
import {
  accessTokenFor,
  getConnection,
  googleConfigured,
  scopeHasContacts,
} from "./googleCalendar";

/**
 * Google Contacts mirror for clients.
 *
 * Every client added on the desk is copied into the lawyer's own Google
 * Contacts (name, phone, email, file number) through the People API, and later
 * edits update that same card instead of creating a duplicate. The Google
 * connection lives in CalendarConnectionModel, so one consent covers both the
 * calendar and the address book.
 *
 * Nothing here may ever fail a client save: a missing permission or a Google
 * hiccup is recorded on the client row and the desk keeps working.
 */

const PEOPLE_API = "https://people.googleapis.com/v1";
const UPDATE_FIELDS = "names,phoneNumbers,emailAddresses,biographies";
const GOOGLE_TIMEOUT_MS = 10_000;

const CONTACTS_PERMISSION_MESSAGE =
  "Google Contacts permission is not granted — open the Schedule page, click Reconnect and tick Contacts on Google's screen.";

async function peopleFetch(conn: any, path: string, init: RequestInit = {}): Promise<Response> {
  const url = path.startsWith("http") ? path : `${PEOPLE_API}/${path}`;
  const send = async (force: boolean) => {
    const token = await accessTokenFor(conn, force);
    return fetch(url, {
      ...init,
      signal: init.signal ?? AbortSignal.timeout(GOOGLE_TIMEOUT_MS),
      headers: {
        ...(init.headers as Record<string, string> | undefined),
        authorization: `Bearer ${token}`,
        ...(init.body ? { "content-type": "application/json" } : {}),
      },
    });
  };
  let res = await send(false);
  if (res.status === 401) res = await send(true);
  return res;
}

async function readError(res: Response): Promise<string> {
  const text = await res.text().catch(() => "");
  if (res.status === 403 && /insufficientPermissions|PERMISSION_DENIED/i.test(text)) {
    return CONTACTS_PERMISSION_MESSAGE;
  }
  return `Google Contacts failed (${res.status}): ${text.slice(0, 260)}`;
}

function buildPerson(client: any, fileNumbers: number[]) {
  const name = String(client.fullName ?? "").trim();
  const phone = String(client.phone ?? "").trim();
  const email = String(client.email ?? "").trim();
  const lines = ["Client in Docketline"];
  if (fileNumbers.length === 1) lines.push(`File #${fileNumbers[0]}`);
  if (fileNumbers.length > 1) lines.push(`Files #${fileNumbers.join(", #")}`);
  return {
    names: [{ givenName: name }],
    phoneNumbers: phone ? [{ value: phone, type: "mobile" }] : [],
    emailAddresses: email ? [{ value: email, type: "home" }] : [],
    biographies: [{ value: lines.join("\n"), contentType: "TEXT_PLAIN" }],
  };
}

/**
 * Create or update the Google Contact for one client, using the client's live
 * cases for the file number line. Returns true when the contact is in step.
 */
export async function syncClientToGoogleContacts(tenantId: string, clientId: string): Promise<boolean> {
  try {
    if (!googleConfigured()) return false;
    const client: any = await ClientModel.findOne({
      id: clientId,
      tenantId,
      isDeleted: { $ne: true },
    }).lean();
    if (!client) return false;
    const conn: any = await getConnection(tenantId);
    if (!conn) return false;

    if (!scopeHasContacts(conn.scope)) {
      await ClientModel.updateOne(
        { id: clientId, tenantId },
        { $set: { googleContactError: CONTACTS_PERMISSION_MESSAGE } },
      );
      return false;
    }

    const cases: any[] = await CaseModel.find({
      tenantId,
      clientId,
      isDeleted: { $ne: true },
    })
      .select("caseNumber")
      .sort({ caseNumber: 1 })
      .lean();
    const fileNumbers = cases
      .map((row) => Number(row.caseNumber))
      .filter((value) => Number.isFinite(value));
    const person = buildPerson(client, fileNumbers);

    let resourceName: string | null = client.googleContactId ?? null;

    if (resourceName) {
      const existingRes = await peopleFetch(
        conn,
        `${resourceName}?personFields=${UPDATE_FIELDS},metadata`,
      );
      if (existingRes.status === 404 || existingRes.status === 410) {
        // Deleted in Google Contacts by hand — make a fresh card below.
        resourceName = null;
      } else if (!existingRes.ok) {
        throw new Error(await readError(existingRes));
      } else {
        const existing: any = await existingRes.json().catch(() => ({}));
        const updateRes = await peopleFetch(
          conn,
          `${resourceName}:updateContact?updatePersonFields=${UPDATE_FIELDS}`,
          {
            method: "PATCH",
            body: JSON.stringify({
              ...(existing?.etag ? { etag: existing.etag } : {}),
              ...person,
            }),
          },
        );
        if (!updateRes.ok) throw new Error(await readError(updateRes));
      }
    }

    if (!resourceName) {
      const createRes = await peopleFetch(
        conn,
        `people:createContact?personFields=${UPDATE_FIELDS}`,
        { method: "POST", body: JSON.stringify(person) },
      );
      if (!createRes.ok) throw new Error(await readError(createRes));
      const created: any = await createRes.json().catch(() => ({}));
      resourceName = created?.resourceName ?? null;
      if (!resourceName) throw new Error("Google Contacts did not return a contact id.");
    }

    await ClientModel.updateOne(
      { id: clientId, tenantId },
      {
        $set: {
          googleContactId: resourceName,
          googleContactSyncedAt: new Date(),
          googleContactError: null,
        },
      },
    );
    return true;
  } catch (error: any) {
    const message = String(error?.message ?? "Google Contacts sync failed").slice(0, 300);
    await ClientModel.updateOne(
      { id: clientId, tenantId },
      { $set: { googleContactError: message } },
    ).catch(() => undefined);
    return false;
  }
}

/**
 * Remove the Google Contact mirrored for a client who was just deleted on the
 * desk. Runs after the client row is soft-deleted, so it reads the stored
 * googleContactId directly. Missing contact (404/410) counts as done.
 */
export async function removeClientFromGoogleContacts(tenantId: string, clientId: string): Promise<boolean> {
  try {
    if (!googleConfigured()) return false;
    const client: any = await ClientModel.findOne({ id: clientId, tenantId })
      .select("googleContactId")
      .lean();
    const resourceName: string | null = client?.googleContactId ?? null;
    if (!client || !resourceName) return false;
    const conn: any = await getConnection(tenantId);
    if (!conn || !scopeHasContacts(conn.scope)) return false;

    const res = await peopleFetch(conn, `${resourceName}:deleteContact`, { method: "DELETE" });
    if (!res.ok && res.status !== 404 && res.status !== 410) {
      throw new Error(await readError(res));
    }

    await ClientModel.updateOne(
      { id: clientId, tenantId },
      {
        $set: {
          googleContactId: null,
          googleContactSyncedAt: null,
          googleContactError: null,
        },
      },
    );
    return true;
  } catch (error: any) {
    const message = String(error?.message ?? "Google Contacts delete failed").slice(0, 300);
    await ClientModel.updateOne(
      { id: clientId, tenantId },
      { $set: { googleContactError: message } },
    ).catch(() => undefined);
    return false;
  }
}

