export const CHATGPT_USAGE_URL = "https://chatgpt.com/settings/usage"
export const TOKEN_SHARING_METHOD = "chatgpt-token-sharing"
/** Legacy Codex OAuth methods whose access tokens are accepted by /wham/usage. */
export const SUPPORTED_OAUTH_METHODS: ReadonlySet<string> = new Set(["chatgpt-browser", "chatgpt-headless"])
