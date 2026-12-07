const SCRAPE_TIMEOUT_MS = 6000;
const MAX_CONTENT_CHARS = 4000;
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const MAX_CACHE_ENTRIES = 50;

const scrapeCache = new Map();

/**
 * Validates that a URL uses http(s) and does not target localhost or private network ranges (SSRF guard).
 */
const validatePublicUrl = (rawUrl) => {
    let parsed;
    try {
        parsed = new URL(rawUrl);
    } catch {
        throw new Error("Invalid URL format.");
    }

    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        throw new Error("Only http and https URLs are supported.");
    }

    const host = parsed.hostname.toLowerCase();
    if (
        host === "localhost" ||
        host === "127.0.0.1" ||
        host === "0.0.0.0" ||
        host === "::1" ||
        host === "[::1]" ||
        host.endsWith(".local") ||
        host.endsWith(".internal")
    ) {
        throw new Error("Local or internal URLs are not allowed.");
    }

    // Block private IPv4 ranges (10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 169.254.0.0/16)
    const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (ipv4Match) {
        const [, a, b] = ipv4Match.map(Number);
        if (
            a === 10 ||
            a === 127 ||
            a === 0 ||
            (a === 169 && b === 254) ||
            (a === 172 && b >= 16 && b <= 31) ||
            (a === 192 && b === 168)
        ) {
            throw new Error("Private network IP addresses are not allowed.");
        }
    }

    return parsed.toString();
};

const getCached = (url) => {
    const entry = scrapeCache.get(url);
    if (!entry) return null;
    if (Date.now() - entry.timestamp > CACHE_TTL_MS) {
        scrapeCache.delete(url);
        return null;
    }
    return entry.content;
};

const setCached = (url, content) => {
    if (scrapeCache.size >= MAX_CACHE_ENTRIES) {
        const oldestKey = scrapeCache.keys().next().value;
        scrapeCache.delete(oldestKey);
    }
    scrapeCache.set(url, { content, timestamp: Date.now() });
};

/**
 * Primary free scraper: Jina Reader returns clean LLM-ready Markdown including image links.
 */
const fetchWithJinaReader = async (url) => {
    const response = await fetch(`https://r.jina.ai/${url}`, {
        method: "GET",
        headers: {
            "Accept": "text/plain, text/markdown",
            "User-Agent": "IRAG-Bot/1.0",
        },
        signal: AbortSignal.timeout(SCRAPE_TIMEOUT_MS),
    });

    if (!response.ok) {
        throw new Error(`Jina Reader failed: ${response.status} ${response.statusText}`);
    }

    const markdown = await response.text();
    if (!markdown || !markdown.trim()) {
        throw new Error("Jina Reader returned empty content.");
    }

    return markdown.trim();
};

/**
 * Fallback local HTML scraper: extracts title, meta description, image URLs/alt-text, and body text.
 */
const fetchDirectHtml = async (url) => {
    const response = await fetch(url, {
        method: "GET",
        headers: {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        },
        signal: AbortSignal.timeout(SCRAPE_TIMEOUT_MS),
    });

    if (!response.ok) {
        throw new Error(`Direct fetch failed: ${response.status} ${response.statusText}`);
    }

    const contentType = response.headers.get("content-type") || "";
    const rawText = await response.text();

    if (!contentType.includes("text/html") && !contentType.includes("application/xhtml")) {
        return rawText.trim();
    }

    const titleMatch = rawText.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const title = titleMatch ? titleMatch[1].replace(/\s+/g, " ").trim() : "Untitled";

    const descMatch = rawText.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["'][^>]*>/i)
        || rawText.match(/<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["'][^>]*>/i);
    const description = descMatch ? descMatch[1].trim() : "";

    // Extract images with alt text (skip data URIs and duplicates)
    const images = [];
    const seenImgs = new Set();
    const imgRegex = /<img\b[^>]*>/gi;
    let imgMatch;
    while ((imgMatch = imgRegex.exec(rawText)) !== null && images.length < 15) {
        const tag = imgMatch[0];
        const srcMatch = tag.match(/\bsrc=["']([^"']+)["']/i);
        if (!srcMatch) continue;
        const rawSrc = srcMatch[1].trim();
        if (!rawSrc || rawSrc.startsWith("data:")) continue;

        let resolvedSrc = rawSrc;
        try {
            resolvedSrc = new URL(rawSrc, url).toString();
        } catch {
            continue;
        }
        if (seenImgs.has(resolvedSrc)) continue;
        seenImgs.add(resolvedSrc);

        const altMatch = tag.match(/\balt=["']([^"']*)["']/i);
        const alt = altMatch ? altMatch[1].trim() : "";
        images.push(alt ? `- ![${alt}](${resolvedSrc})` : `- ${resolvedSrc}`);
    }

    // Strip scripts, styles, and tags for readable body text
    const cleanedBody = rawText
        .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
        .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
        .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/&nbsp;/g, " ")
        .replace(/&amp;/g, "&")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/\s+/g, " ")
        .trim();

    let formatted = `Title: ${title}\nURL: ${url}\n`;
    if (description) formatted += `Description: ${description}\n`;
    formatted += `\nContent:\n${cleanedBody}\n`;
    if (images.length > 0) {
        formatted += `\nImages found on page:\n${images.join("\n")}\n`;
    }
    return formatted;
};

/**
 * Scrapes a public URL using Jina Reader first, falling back to direct HTML extraction.
 */
const scrapeUrl = async (rawUrl) => {
    try {
        const safeUrl = validatePublicUrl(rawUrl);

        const cached = getCached(safeUrl);
        if (cached) {
            console.log(`[Scraper Service] Cache hit for: ${safeUrl}`);
            return cached;
        }

        console.log(`\n\n[Scraper Service] Scraping URL: ${safeUrl}\n--------------------`);

        let content;
        try {
            content = await fetchWithJinaReader(safeUrl);
            console.log(`[Scraper Service] Scraped via Jina Reader (${content.length} chars)`);
        } catch (jinaError) {
            console.warn(`[Scraper Service] Jina Reader failed (${jinaError.message}), falling back to direct HTML fetch...`);
            content = await fetchDirectHtml(safeUrl);
            console.log(`[Scraper Service] Scraped via direct HTML fallback (${content.length} chars)`);
        }

        const truncated = content.length > MAX_CONTENT_CHARS
            ? `${content.slice(0, MAX_CONTENT_CHARS)}\n\n[Content truncated at ${MAX_CONTENT_CHARS} characters]`
            : content;

        const result = `--- SCRAPED WEBPAGE CONTENT ---\nSource URL: ${safeUrl}\n\n${truncated}\n--- END OF SCRAPED CONTENT ---`;
        setCached(safeUrl, result);
        return result;
    } catch (error) {
        console.error(`[Scraper Service] Error scraping "${rawUrl}": ${error.message}`);
        return `Error scraping URL "${rawUrl}": ${error.message}`;
    }
};

module.exports = { scrapeUrl };
