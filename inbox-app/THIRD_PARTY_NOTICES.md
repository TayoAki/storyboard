# Other people's work

## Packages this app runs on

Installed by pnpm and listed in the lockfile, each with its own licence file. Those the assistant and the web browser brought in:

| Package | What for | Licence |
|---|---|---|
| `@copilotkit/core`, `@copilotkit/runtime` | The conversation between the page and the model, and tool calls | MIT |
| `ai`, `@ai-sdk/openai` | Talking to an OpenAI-compatible model service | Apache-2.0 |
| `@huggingface/transformers` | Turning speech into words on the person’s own computer, when they choose that | Apache-2.0 |
| `agent-browser` | Driving a browser from the command line | Apache-2.0 |
| `@renderinc/sdk` | Starting and stopping Render sandboxes | MIT |

## Fetched by the browser, when a person chooses “This computer only” under Voice

- The model `onnx-community/whisper-base` (OpenAI Whisper, Apache-2.0), from Hugging Face.
- ONNX Runtime Web (MIT), which runs it, from jsDelivr.

## Ideas, with no code taken

- **OpenWhispr** (github.com/OpenWhispr/openwhispr, MIT): hold a key and talk anywhere, with a choice between a service and one’s own computer.
- **Clicky** (github.com/farzaa/clicky, MIT), a Mac app: a helper beside your work that flies a pointer to what it is talking about. Ours is written from scratch for the web.
- **Marshal Factory v2** (github.com/ski043/marshal-factory-v2, MIT): giving an agent a browser inside a Render sandbox. We took the idea, not the coding factory around it.
- **Inbox Zero** (github.com/elie222/inbox-zero): studied to learn what people need from such an app. Its licence does not allow selling or rebranding it, and none of its code, wording or design is in this app.
