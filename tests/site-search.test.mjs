import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import test from "node:test";
import ts from "typescript";

const sortingSource = readFileSync(new URL("../src/lib/search-results.ts", import.meta.url), "utf8");
const sortingModule = ts.transpileModule(sortingSource, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { sortSearchResults } = await import(`data:text/javascript;base64,${Buffer.from(sortingModule).toString("base64")}`);
const result = (url, excerpt = "Shared description") => ({ url, excerpt, meta: { title: url } });

test("matching descriptions prefer shallower pages before pagination without moving unrelated results", () => {
  const child = result("/research/program/projects/example/");
  const unrelated = Array.from({ length: 10 }, (_, index) => result(`/news/${index}/`, `News ${index}`));
  const parent = result("/research/program/");
  const input = [child, ...unrelated, parent];
  const sorted = sortSearchResults(input);
  assert.deepEqual(sorted, [parent, ...unrelated, child]);
  assert.equal(sorted.slice(0, 10)[0], parent);
  assert.equal(input[0], child);
});

test("description matching ignores highlighting, capitalization, and whitespace", () => {
  const child = result("/program/topic/", "Shared <mark>description</mark>");
  const parent = result("/program/", "  SHARED\n description  ");
  assert.deepEqual(sortSearchResults([child, parent]), [parent, child]);
});

test("shared titles promote overview pages even when excerpts differ and the overview starts beyond page one", () => {
  const resources = result("/search/research-areas/automation-program/resources/", "Automation publications");
  resources.meta.title = "Automation Program | ITS Joint Program Office";
  const overview = result("/search/research-areas/automation-program", "Program Overview Driving automation");
  overview.meta.title = resources.meta.title;
  const unrelated = Array.from({ length: 10 }, (_, index) => result(`/news/${index}/`, `News ${index}`));
  assert.deepEqual(sortSearchResults([resources, ...unrelated, overview]), [overview, ...unrelated, resources]);
});

test("URL depth ignores origins, query strings, fragments, trailing slashes, and index.html", () => {
  const child = result("https://example.org/site/program/topic/?q=/extra/path#section");
  const parent = result("/site/program/index.html");
  const sibling = result("/site/another-program");
  const root = result("/site/");
  assert.deepEqual(sortSearchResults([child, parent, sibling, root]), [root, parent, sibling, child]);
});

test("matched ancestors precede children with distinct titles and excerpts across pagination", () => {
  const child = result("/search/research-areas/automation-program/focus-areas/ads/?from=search#goal", "ADS research");
  const focus = result("/search/research-areas/automation-program/focus-areas", "Four research areas");
  const overview = result("/search/research-areas/automation-program/index.html", "Program overview");
  const unrelated = Array.from({ length: 10 }, (_, index) => result(`/news/${index}/`, `News ${index}`));
  const input = [child, ...unrelated, focus, overview];
  assert.deepEqual(sortSearchResults(input), [overview, focus, child, ...unrelated]);
  assert.equal(input[0], child);
});

test("ancestor ordering respects path boundaries and origins and never invents missing parents", () => {
  const input = [
    result("/program-other/topic/", "Specific topic"),
    result("https://external.example/program/topic/", "External topic"),
    result("/program/", "Program overview"),
  ];
  assert.deepEqual(sortSearchResults(input), input);
});

test("distinct or empty descriptions and equal-depth ties retain Pagefind relevance order", () => {
  const input = [
    result("/deep/specific/page/", "Unique relevant description"),
    result("/deep/empty/page/", ""),
    result("/program/second/"),
    result("/program/first/"),
    result("/", ""),
  ];
  assert.deepEqual(sortSearchResults(input), input);
  assert.deepEqual(sortSearchResults([]), []);
});

const dist = fileURLToPath(new URL("../dist/", import.meta.url));
const files = directory => readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
  const file = path.join(directory, entry.name);
  return entry.isDirectory() ? files(file) : [file];
});
// These integration checks inspect the actual Pagefind output from npm run build.
const records = files(path.join(dist, "pagefind", "fragment")).map(file => {
  const decoded = gunzipSync(readFileSync(file)).toString("utf8");
  return JSON.parse(decoded.slice(decoded.indexOf("{")));
});
const indexed = new Map(records.map(record => [record.url, record]));
const html = files(dist).filter(file => file.endsWith(".html") && !file.includes(`${path.sep}pagefind${path.sep}`));
const route = file => "/" + path.relative(dist, file).split(path.sep).join("/").replace(/index\.html$/, "");

test("Automation pages have distinct indexed titles and SEO descriptions while retaining the section banner", () => {
  const automation = records.filter(record => record.url.startsWith("/research-areas/automation-program/"));
  assert.equal(automation.length, 12);
  assert.equal(new Set(automation.map(record => record.meta.title)).size, automation.length);
  const descriptions = new Set();
  for (const record of automation) {
    const file = path.join(dist, record.url, "index.html");
    const source = readFileSync(file, "utf8");
    const description = source.match(/<meta\b[^>]*name="description"[^>]*content="([^"]+)"/)?.[1];
    assert.ok(description?.trim(), record.url);
    descriptions.add(description);
    assert.match(source, /class="banner-title"[^>]*>\s*Automation Program\s*<\/div>/, record.url);
    assert.ok(!/^Automation Program(?:\s|$)/.test(record.content), `Shared banner is indexed: ${record.url}`);
  }
  assert.equal(descriptions.size, automation.length);
  assert.equal(indexed.get("/research-areas/automation-program/").meta.title, "Automation Program | ITS Joint Program Office");
  assert.equal(indexed.get("/research-areas/automation-program/resources/").meta.title, "Resources | Automation Program | ITS Joint Program Office");
  assert.equal(indexed.get("/research-areas/automation-program/focus-areas/human-factors/").meta.title, "Human Factors | Automation Program | ITS Joint Program Office");
});

test("the indexed Automation overview sorts ahead of its resource pages", () => {
  const overview = indexed.get("/research-areas/automation-program/");
  const resources = indexed.get("/research-areas/automation-program/resources/");
  assert.ok(overview, "Automation overview must be indexed");
  assert.ok(resources, "Automation resources must be indexed");
  const results = [resources, overview].map(record => ({
    url: record.url,
    meta: record.meta,
    excerpt: record.content.slice(0, 250),
  }));
  assert.equal(sortSearchResults(results)[0].url, overview.url);
});

test("the built index covers all published pages but excludes utility pages and redirects", () => {
  const contentPages = html.filter(file => {
    const source = readFileSync(file, "utf8");
    return /<html\b/.test(source) && !["/404.html", "/search/"].includes(route(file));
  });
  assert.ok(contentPages.length > 0, "Build the site before running search tests");
  assert.deepEqual(new Set(indexed.keys()), new Set(contentPages.map(route)));
});

test("page text is indexed without shared header, navigation, or footer content", () => {
  assert.ok(indexed.get("/").content.includes("Road Safety Innovation Expo"));
  assert.ok(indexed.get("/research-areas/super-intelligence/").content.includes("resilient"));
  assert.ok(records.some(record => record.url.includes("/newsletter-archive/") && record.content.includes("NACFE")));
  for (const record of records) {
    assert.ok(record.meta.title, record.url);
    assert.ok(!record.content.includes("An official website of the United States government"), record.url);
    assert.ok(!record.content.includes("Search this site"), record.url);
    assert.ok(!record.content.includes("Policies, Rights, and Legal"), record.url);
  }
});

test("every rendered page has a base-aware header search form outside the collapsed menu", () => {
  for (const file of html) {
    const source = readFileSync(file, "utf8");
    if (!/<html\b/.test(source)) continue;
    const header = source.match(/<header\b[\s\S]*?<\/header>/)?.[0];
    assert.ok(header, file);
    const form = header.match(/<form\b[^>]*role="search"[\s\S]*?<\/form>/)?.[0];
    assert.ok(form, file);
    assert.match(form, /method="get"/, file);
    const action = form.match(/action="([^"]+)"/)?.[1];
    assert.ok(action?.startsWith("/") && !action.startsWith("//") && action.endsWith("/search/"), file);
    assert.match(form, /name="q"/, file);
    assert.match(form, /<label[^>]*for="header-site-search"/, file);
    assert.ok(header.indexOf(form) < header.indexOf('id="navbar-content"'), file);
    assert.equal((source.match(/id="header-site-search"/g) ?? []).length, 1, file);
  }
});
