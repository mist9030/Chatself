export async function getLinkPreview(url) {
  try {
    const proxy = `https://api.allorigins.win/get?url=${encodeURIComponent(url)}`;
    const res = await fetch(proxy);
    const data = await res.json();
    const html = data.contents;

    const parser = new DOMParser();
    const doc = parser.parseFromString(html, "text/html");

    const getMeta = (name) =>
      doc.querySelector(`meta[property="${name}"]`)?.getAttribute("content") ||
      doc.querySelector(`meta[name="${name}"]`)?.getAttribute("content") || "";

    const title =
      getMeta("og:title") ||
      getMeta("twitter:title") ||
      doc.querySelector("title")?.textContent ||
      url;

    const description =
      getMeta("og:description") ||
      getMeta("twitter:description") ||
      getMeta("description") || "";

    const image =
      getMeta("og:image") ||
      getMeta("twitter:image") || "";

    const domain = new URL(url).hostname.replace("www.", "");

    return { title, description, image, domain };
  } catch {
    return null;
  }
}