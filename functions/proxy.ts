const DEFAULT_API_BASE_URL = "https://music-api.gdstudio.xyz/api.php";
const KUWO_HOST_PATTERN = /(^|\.)kuwo\.cn$/i;
function cors(init?: Headers): Headers {
  const h = new Headers(init);
  h.delete("content-encoding");
  h.set("Access-Control-Allow-Origin", "*");
  h.set("Access-Control-Expose-Headers", "Content-Length, Content-Range, Accept-Ranges");
  return h;
}
function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Access-Control-Allow-Origin": "*", "Cache-Control": "no-store" } });
}
async function kuwoFallback(p: URLSearchParams): Promise<Response | null> {
  const types = p.get("types") || "";
  const ua = { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", Referer: "https://www.kuwo.cn/" };
  try {
    if (types === "search") {
      const name = p.get("name") || "";
      const count = p.get("count") || "20";
      const page = Math.max(0, parseInt(p.get("pages") || "1") - 1);
      const u = "https://search.kuwo.cn/r.s?client=kt&all=" + encodeURIComponent(name) + "&pn=" + page + "&rn=" + count + "&ver=kwplayer_ar_9.2.2.1&vipver=1&show_copyright_off=1&newver=1&ft=music&cluster=0&strategy=2012&encoding=utf8&rformat=json&vermerge=1&mobi=1&issubtitle=1";
      const r = await fetch(u, { headers: ua });
      const d: any = await r.json();
      const list = (d.abslist || []).map((s: any) => {
        const id = String(s.MUSICRID || "").replace("MUSIC_", "");
        return { id, name: s.NAME || s.SONGNAME || "", artist: [s.ARTIST || ""], album: s.ALBUM || "", pic_id: s.web_albumpic_short || s.albumpic || "", url_id: id, lyric_id: id, source: "kuwo" };
      }).filter((s: any) => s.id);
      return json(list);
    }
    if (types === "url") {
      const id = p.get("id") || "";
      let best: any = null;
      for (const br of [128, 320, 96, 64]) {
        const r = await fetch("https://antiserver.kuwo.cn/anti.s?format=mp3&rid=MUSIC_" + id + "&type=convert_url3&br=" + br + "kmp3&from=web", { headers: ua });
        const t = await r.text();
        let url = "";
        try { url = JSON.parse(t).url || ""; } catch { url = t.trim(); }
        if (!url.startsWith("http")) continue;
        let size = 0;
        try {
          const h = await fetch(url, { method: "HEAD", headers: ua });
          size = parseInt(h.headers.get("content-length") || "0");
        } catch {}
        if (!best || size > best.size) best = { url, br, size };
        if (size > 1000000) break;
      }
      if (!best) return json({ url: "", br: 0, size: 0 });
      return json({ url: best.url.replace(/^https:/, "http:"), br: best.br, size: best.size });
    }
    if (types === "pic") {
      const id = p.get("id") || "";
      const url = id.startsWith("http") ? id : "https://img1.kuwo.cn/star/albumcover/500/" + id;
      return json({ url });
    }
    if (types === "lyric") {
      const id = p.get("id") || "";
      const r = await fetch("https://m.kuwo.cn/newh5/singles/songinfoandlrc?musicId=" + id, { headers: ua });
      const d: any = await r.json();
      const lines = (d?.data?.lrclist || []).map((l: any) => {
        const sec = parseFloat(l.time || "0");
        const mm = String(Math.floor(sec / 60)).padStart(2, "0");
        const ss = (sec % 60).toFixed(2).padStart(5, "0");
        return "[" + mm + ":" + ss + "]" + (l.lineLyric || "");
      });
      return json({ lyric: lines.join(String.fromCharCode(10)), tlyric: "" });
    }
  } catch { return null; }
  return null;
}
export async function onRequest(context: any): Promise<Response> {
  const { request, env } = context;
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET,HEAD,OPTIONS", "Access-Control-Allow-Headers": "*" } });
  const url = new URL(request.url);
  const target = url.searchParams.get("target") || url.searchParams.get("url");
  if (target) {
    try {
      const t = new URL(target);
      if (!KUWO_HOST_PATTERN.test(t.hostname)) return json({ error: "forbidden" }, 403);
      const headers: any = { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", Referer: "https://www.kuwo.cn/" };
      const range = request.headers.get("Range");
      if (range) headers.Range = range;
      const r = await fetch(t.toString(), { method: request.method === "HEAD" ? "HEAD" : "GET", headers });
      const h = cors(r.headers);
      h.set("Accept-Ranges", "bytes");
      if (!h.get("content-type") || h.get("content-type")?.includes("text")) h.set("Content-Type", "audio/mpeg");
      return new Response(request.method === "HEAD" ? null : r.body, { status: r.status, headers: h });
    } catch { return json({ error: "proxy failed" }, 502); }
  }
  if (url.searchParams.get("source") === "kuwo") { const fb = await kuwoFallback(url.searchParams); if (fb) return fb; }   const base = (env && env.MUSIC_API_BASE) || DEFAULT_API_BASE_URL;
  try {
    const r = await fetch(((env && env.MUSIC_API_BASE) || DEFAULT_API_BASE_URL) + "?" + url.searchParams.toString(), { headers: { "User-Agent": "Mozilla/5.0" } });
    if (r.ok) {
      const text = await r.text();
      if (text && text !== "[]") return new Response(text, { status: 200, headers: cors(r.headers) });
    }
    const fb = await kuwoFallback(url.searchParams);
    if (fb) return fb;
    return json({ error: "upstream failed" }, 502);
  } catch {
    const fb = await kuwoFallback(url.searchParams);
    if (fb) return fb;
    return json({ error: "upstream failed" }, 502);
  }
}
