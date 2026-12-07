const Openai = require("openai");
const { systemPrompt } = require("../utils/systemPrompt.js");
const { availabletools, executeTool } = require("./tool.service.js");


/* SDK Open Ai */
const defaultHeaders = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
};
if (process.env.SITE_URL) {
    defaultHeaders['HTTP-Referer'] = process.env.SITE_URL;
}
if (process.env.SITE_NAME) {
    defaultHeaders['X-Title'] = process.env.SITE_NAME;
}

const openai = new Openai({
    baseURL: process.env.GROQ_BASE_URL,
    apiKey: process.env.GROQ_API_KEY,
    defaultHeaders: defaultHeaders,
});


const MODEL_MAPPING = {
    "Openai 120b": "openai/gpt-oss-120b",
    "Openai 20b": "openai/gpt-oss-20b",
    "qwen 27B": "qwen/qwen3.8-27b"
    // Add more mappings as needed
};



/* Model names form app.clod */
/* The control loops through the array and uses models if previous one fails */
const AUTO_MODELS = [
    "openai/gpt-oss-120b",
    "openai/gpt-oss-20b",
    "qwen/qwen3.8-27b"

];

//Here Messages params are Context Array of previous conversation
const summarizeHistory = async (messages) => {
    // If messages are few, no need to summarize
    if (messages.length < 5) return messages;

    try {
        const historyText = messages.map(m => `${m.role}: ${m.content}`).join("\n");
        const summaryResponse = await openai.chat.completions.create({
            model: "openai/gpt-oss-20b", // Use a fast, free model for summarization
            messages: [
                { role: "system", content: "Summarize the following conversation history concisely in 5-6 sentences. Maintain key facts." },
                { role: "user", content: historyText }
            ]
        });

        const summary = summaryResponse.choices[0].message.content;

        console.log("\n--------------------\n[AI Service] Context is large (>10 messages). Summarizing history...\n--------------------\n");
        console.log("\n--------------------\n[AI Service] Generated Summary:\n--------------------\n", summary);

        return [
            { role: "system", content: `Previous Context Summary: ${summary}` },
            messages[messages.length - 1] // Always keep the very last message (User's new query) as is
        ];
    } catch (e) {
        console.error("\n--------------------\n[AI Service] Summarization failed, using full history:\n--------------------\n", e);
        return messages;
    }
};

const generateResponse = async (messages, selectedModel, toolConfig) => {
    try {
        let modelsToTry = [];

        // ... (Model selection logic remains same) ...
        if (selectedModel === "auto") {
            modelsToTry = [...AUTO_MODELS];
        } else {
            const isSelectedModel_Valid = MODEL_MAPPING[selectedModel];
            if (!isSelectedModel_Valid) {
                return { error: "Invalid Model" };
            }
            modelsToTry.push(isSelectedModel_Valid);
        }

        const finalMessages = messages.length > 10 ? await summarizeHistory(messages) : messages;

        // Wrap the streaming logic inside an AsyncGenerator to immediately return the stream object instance
        const streamGenerator = async function* () {
            for (let model of modelsToTry) {
                try {
                    let currentMessages = [
                        { role: "system", content: systemPrompt() },
                        ...finalMessages
                    ];

                    console.log(`\n--------------------\n[AI Service] Attempting model: ${model}\n--------------------\n`);

                    let isToolCall = true;
                    let toolIteration = 0;
                    const MAX_TOOL_ITERATIONS = 4;

                    while (isToolCall) {
                        /* Now filter the tools wich are true */
                        const activeTools = toolIteration < MAX_TOOL_ITERATIONS
                            ? availabletools.filter(tool => toolConfig[tool.function.name] === true)
                            : [];

                        // If the array is empty (or max tool rounds reached), pass 'undefined' to force final answer
                        const finalToolsToPass = activeTools.length > 0 ? activeTools : undefined;

                        console.log(`[DEBUG] Call to OpenAI (stream: true) started at ${new Date().toISOString()}`);

                        const stream = await openai.chat.completions.create({
                            model: model,
                            messages: currentMessages,
                            stream: true,
                            tools: finalToolsToPass,
                            tool_choice: finalToolsToPass ? "auto" : undefined
                        });

                        let toolCallsCollector = {};
                        let hasToolCallsInStream = false;
                        let fullContent = "";

                        for await (const chunk of stream) {
                            const delta = chunk.choices[0]?.delta;

                            if (delta?.tool_calls) {
                                hasToolCallsInStream = true;
                                for (const tc of delta.tool_calls) {
                                    if (!toolCallsCollector[tc.index]) {
                                        toolCallsCollector[tc.index] = {
                                            id: tc.id,
                                            type: "function",
                                            function: { name: tc.function?.name || "", arguments: tc.function?.arguments || "" }
                                        };
                                    } else {
                                        if (tc.function?.name) toolCallsCollector[tc.index].function.name += tc.function.name;
                                        if (tc.function?.arguments) toolCallsCollector[tc.index].function.arguments += tc.function.arguments;
                                    }
                                }
                            } else if (delta?.content) {
                                fullContent += delta.content;
                                yield chunk; // Stream to user in real-time immediately!
                            }
                        }

                        if (hasToolCallsInStream) {
                            const toolCallsArray = Object.values(toolCallsCollector);
                            console.log(`\n🤖 [AI Tool Request] Model requested ${toolCallsArray.length} tool(s):`, toolCallsArray.map(t => t.function.name));

                            currentMessages.push({
                                role: "assistant",
                                content: fullContent || null, // Can be null if it just returned tool calls
                                tool_calls: toolCallsArray
                            });

                            const toolResults = await Promise.all(
                                toolCallsArray.map(async (toolcall) => {
                                    let args = {};
                                    try {
                                        args = JSON.parse(toolcall.function.arguments || "{}");
                                    } catch (e) {
                                        console.error("JSON parse error for tool arguments:", e);
                                    }

                                    if (toolcall.function.name === "perform_web_search") {
                                        console.log(`🌐 [WEB SEARCH ROUTE] Executing query: "${args.query}"`);
                                    } else {
                                        console.log(`⚙️ [TOOL ROUTE] Executing tool: "${toolcall.function.name}" with args:`, args);
                                    }

                                    const toolresult = await executeTool(toolcall.function.name, args);
                                    console.log(`✅ [TOOL COMPLETED] Finished: "${toolcall.function.name}"\n`);

                                    return {
                                        tool_call_id: toolcall.id,
                                        role: "tool",
                                        name: toolcall.function.name,
                                        content: toolresult || "Executed, but returned blank.",
                                    };
                                })
                            );

                            currentMessages.push(...toolResults);
                            toolIteration += 1;
                            isToolCall = true; // loop will continue
                        } else {
                            isToolCall = false; // We got the final stream, tools are done
                            return; // exit generator gracefully
                        }
                    }
                } catch (error) {
                    console.log(`\n--------------------\n`, "[AI Service] Model ", model, " failed:", error.message, "\n--------------------\n");
                    continue; // try next model fallback
                }
            }

            // Exiting without returning natively means all models failed
            yield { choices: [{ delta: { content: "\n[Error: No response from any model]" } }] };
        };

        return streamGenerator();

    } catch (error) {
        return { error: "Error in generating response from (generateResponse function)", message: error.message };
    }
};

module.exports = {
    generateResponse,
    MODEL_MAPPING
}
