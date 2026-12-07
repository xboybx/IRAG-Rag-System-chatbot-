const { performWebSearch } = require("./webSearch.service.js");
const { scrapeUrl } = require("./scraper.service.js");

/* Tools are simply a json examples , how a ai should answer us accc to the tool or the json */
/* Web Search Tool */
const websearchTool = {
    type: "function",
    function: {
        name: "perform_web_search",
        description: "search in the web/Internet for real-Time information,latest news,prices,weather,or details about events that are not currently in your knowlege Base",
        parameters: {
            type: "object",
            properties: {
                query: {
                    type: "string",
                    description: "The optimixed seach query to send the seach Engine(e.g., 'Ethereum price today', 'latest tech news')",
                }
            },
            required: ["query"]
        }
    }
}

/* URL Scraper Tool */
const scrapeUrlTool = {
    type: "function",
    function: {
        name: "scrape_url",
        description: "Fetch and read the full content (text, markdown, and image URLs/alt-text) of a specific webpage URL. Use this when the user provides a URL or when web search snippets need deeper reading.",
        parameters: {
            type: "object",
            properties: {
                url: {
                    type: "string",
                    description: "The full http or https URL to scrape (e.g., 'https://example.com/article')",
                }
            },
            required: ["url"]
        }
    }
};

const availabletools = [
    websearchTool,
    scrapeUrlTool
]

const executeTool = async (toolName, toolArgs) => {

    switch (toolName) {
        case "perform_web_search":
            return await performWebSearch(toolArgs.query)
        case "scrape_url":
            return await scrapeUrl(toolArgs.url)
        default:
            console.warn(`[Tool Service] Unknown tool requested: ${toolName}`)
            return `Error: Tool '${toolName}' is not recognized by the system.`;

    }

}

module.exports = {
    availabletools,
    executeTool
};

