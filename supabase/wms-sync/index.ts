// Water me, Sacky: shared household store for the plant app.
// No login: the long house code in the link is the key. Every table is closed to the public keys;
// only this function (service role) touches them.
import { createClient } from "jsr:@supabase/supabase-js@2";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "content-type",
  "Access-Control-Max-Age": "86400",
};
const out = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store" } });
const bad = (error: string, status = 400) => out(status, { ok: false, error });

const HOUSE = /^[a-z2-7]{26}$/;
const ITEM_ID = /^[@A-Za-z0-9_-]{1,40}$/;
const PHOTO_ID = /^[A-Za-z0-9_-]{1,40}$/;
const MAX_BODY = 2_500_000, MAX_CHANGES = 300, MAX_ITEM = 150_000, MAX_PHOTO = 600_000;
const MAX_HOUSES = 500, MAX_PHOTOS = 3000, MAX_GET = 6;
const isImg = (s: unknown) => typeof s === "string" && s.startsWith("data:image/") && !/["'\\\s()]/.test(s);

async function houseExists(code: string) {
  const { data, error } = await db.from("wms_houses").select("code").eq("code", code).maybeSingle();
  if (error) throw error;
  return !!data;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return bad("post_only", 405);
  let raw: string;
  try { raw = await req.text(); } catch { return bad("unreadable"); }
  if (raw.length > MAX_BODY) return bad("too_big", 413);
  let b: any;
  try { b = JSON.parse(raw); } catch { return bad("not_json"); }
  if (!b || typeof b !== "object") return bad("not_json");
  const house = b.house;
  if (typeof house !== "string" || !HOUSE.test(house)) return bad("bad_house");

  try {
    if (b.op === "create") {
      if (await houseExists(house)) return bad("exists", 409);
      const { count, error: ce } = await db.from("wms_houses").select("code", { count: "exact", head: true });
      if (ce) throw ce;
      if ((count ?? 0) >= MAX_HOUSES) return bad("full", 507);
      const { error } = await db.from("wms_houses").insert({ code: house });
      if (error) throw error;
      return out(200, { ok: true, rev: 0 });
    }

    if (b.op === "sync") {
      const since = b.since;
      if (!Number.isInteger(since) || since < 0) return bad("bad_since");
      const changes = b.changes ?? [];
      if (!Array.isArray(changes) || changes.length > MAX_CHANGES) return bad("bad_changes");
      const limit = Date.now() + 86_400_000;
      const seen = new Set<string>();
      for (const c of changes) {
        if (!c || typeof c !== "object") return bad("bad_change");
        if (typeof c.id !== "string" || !ITEM_ID.test(c.id) || seen.has(c.id)) return bad("bad_change_id");
        seen.add(c.id);
        if (!Number.isInteger(c.m) || c.m <= 0) return bad("bad_change_time");
        if (c.m > limit) return bad("clock_ahead");
        if (c.by != null && (typeof c.by !== "string" || c.by.length > 20)) return bad("bad_change_by");
        if (c.del != null && typeof c.del !== "boolean") return bad("bad_change_del");
        if (!c.del && c.data == null) return bad("bad_change_data");
        if (JSON.stringify(c.data ?? null).length > MAX_ITEM) return bad("change_too_big", 413);
      }
      const clean = changes.map((c: any) => ({ id: c.id, m: c.m, by: c.by ?? "", del: !!c.del, data: c.del ? null : c.data }));
      const { data, error } = await db.rpc("wms_sync", { p_house: house, p_since: since, p_changes: clean });
      if (error) {
        if (String(error.message).includes("wms_too_many_items")) return bad("too_many_items", 507);
        throw error;
      }
      if (data == null) return bad("no_house", 404);
      return out(200, { ok: true, rev: data.rev, took: data.took, items: data.items });
    }

    if (b.op === "photo_put") {
      if (typeof b.id !== "string" || !PHOTO_ID.test(b.id)) return bad("bad_photo_id");
      if (!isImg(b.data)) return bad("bad_photo");
      if (b.data.length > MAX_PHOTO) return bad("photo_too_big", 413);
      if (!(await houseExists(house))) return bad("no_house", 404);
      const { count, error: ce } = await db.from("wms_photos").select("id", { count: "exact", head: true }).eq("house", house);
      if (ce) throw ce;
      if ((count ?? 0) >= MAX_PHOTOS) return bad("too_many_photos", 507);
      const { error } = await db.from("wms_photos").upsert({ house, id: b.id, data: b.data });
      if (error) throw error;
      return out(200, { ok: true });
    }

    if (b.op === "photo_get") {
      const ids = b.ids;
      if (!Array.isArray(ids) || !ids.length || ids.length > MAX_GET || !ids.every((i) => typeof i === "string" && PHOTO_ID.test(i))) return bad("bad_photo_ids");
      if (!(await houseExists(house))) return bad("no_house", 404);
      const { data, error } = await db.from("wms_photos").select("id,data").eq("house", house).in("id", ids);
      if (error) throw error;
      const photos: Record<string, string> = {};
      for (const r of data ?? []) photos[r.id] = r.data;
      return out(200, { ok: true, photos });
    }

    if (b.op === "photo_del") {
      if (typeof b.id !== "string" || !PHOTO_ID.test(b.id)) return bad("bad_photo_id");
      const { error } = await db.from("wms_photos").delete().eq("house", house).eq("id", b.id);
      if (error) throw error;
      return out(200, { ok: true });
    }

    return bad("bad_op");
  } catch (e) {
    console.error("wms-sync", b?.op, e);
    return bad("server", 500);
  }
});
