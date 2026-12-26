const SOURCE_PAGE = "https://github.com/JuanMiowo/lat-addon";
const HEADERS = { "Api-User-Agent": "NuvioCommonsDemo/1.1 (" + SOURCE_PAGE + ")" };

function getJson(url) {
  return fetch(url, { headers: HEADERS }).then(response => {
    if (!response.ok) throw new Error("HTTP " + response.status);
    return response.json();
  });
}

function value(row, key) {
  return row[key] ? row[key].value : "";
}

function fileKey(title) {
  return title.replace(/_/g, " ");
}

function commonsTitle(url) {
  const match = /^https?:\/\/commons\.wikimedia\.org\/wiki\/Special:FilePath\/([^?#]+)$/i.exec(url);
  return match ? fileKey("File:" + decodeURIComponent(match[1])) : "";
}

function language(row) {
  const id = value(row, "language").split("/").pop();
  if (id === "Q56649449") return "es-419";
  if (id === "Q1860") return "en";
  if (id === "Q5287") {
    return value(row, "originalJapanese") === "true" ? "ja-original" : "ja";
  }
  return "";
}

function priority(row) {
  const order = value(row, "anime") === "true"
    ? ["ja-original", "es-419", "en"]
    : ["es-419", "en"];
  const index = order.indexOf(language(row));
  return index === -1 ? order.length : index;
}

function getStreams(rawId, mediaType) {
  if (mediaType !== "movie") return Promise.resolve([]);

  const id = String(rawId).replace(/^tmdb:/, "");
  const property = /^tt\d{7,12}$/.test(id) ? "P345"
    : /^\d{1,10}$/.test(id) ? "P4947"
    : null;
  if (!property) return Promise.resolve([]);

  const query = `
    SELECT DISTINCT ?file ?language ?anime ?originalJapanese WHERE {
      ?work wdt:${property} "${id}"; p:P10 ?video.
      ?video ps:P10 ?file; pq:P3831 wd:Q89347362.
      FILTER NOT EXISTS { ?video wikibase:rank wikibase:DeprecatedRank. }
      OPTIONAL { ?video pq:P407 ?language. }
      BIND(EXISTS {
        { ?work wdt:P31/wdt:P279* wd:Q1107. }
        UNION { ?work wdt:P136/wdt:P279* wd:Q1107. }
      } AS ?anime)
      BIND(EXISTS { ?work wdt:P364 wd:Q5287. } AS ?originalJapanese)
    }
    LIMIT 20
  `;

  const searchUrl = "https://query.wikidata.org/sparql?format=json&query=" +
    encodeURIComponent(query);

  return getJson(searchUrl).then(data => {
    const candidates = new Map();
    const rows = data.results ? data.results.bindings : [];

    rows.forEach(row => {
      const title = commonsTitle(value(row, "file"));
      if (!title) return;
      const previous = candidates.get(title);
      if (!previous || priority(row) < priority(previous)) {
        candidates.set(title, row);
      }
    });

    if (!candidates.size) return [];

    const filesUrl = "https://commons.wikimedia.org/w/api.php" +
      "?action=query&format=json&formatversion=2&origin=*" +
      "&prop=imageinfo&iiprop=url%7Cmime%7Cextmetadata" +
      "&iiextmetadatafilter=Copyrighted&titles=" +
      encodeURIComponent(Array.from(candidates.keys()).join("|"));

    return getJson(filesUrl).then(result => {
      if (result.error) throw new Error(result.error.code);

      const labels = {
        "es-419": "Latin American Spanish (declared)",
        en: "English (declared)",
        "ja-original": "Original Japanese (declared)",
        ja: "Japanese (declared)"
      };
      const pages = result.query ? result.query.pages : [];

      return pages.reduce((streams, page) => {
        const row = candidates.get(fileKey(page.title));
        const info = page.imageinfo && page.imageinfo[0];
        const rights = info && info.extmetadata && info.extmetadata.Copyrighted;

        if (!row || !info || !/^video\//.test(info.mime) ||
            !/^https:\/\/upload\.wikimedia\.org\//.test(info.url) ||
            !rights || String(rights.value).toLowerCase() !== "false") {
          return streams;
        }

        streams.push({
          rank: priority(row),
          stream: {
            name: "Wikimedia Commons",
            title: page.title.replace(/^File:/, "") + " · " +
              (labels[language(row)] || "Audio unverified"),
            url: info.url
          }
        });
        return streams;
      }, []).sort((a, b) => a.rank - b.rank).map(entry => entry.stream);
    });
  }).catch(error => {
    console.error("Wikimedia Commons Demo:", error.message);
    return [];
  });
}

module.exports = { getStreams };
