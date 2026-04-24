// Topic-inference system prompt for the shared Haiku model. Kept short +
// stable so the ephemeral prompt cache stays warm across refreshes.
export const TOPIC_INFERENCE_SYSTEM_PROMPT = `You summarise what a short live transcript is about, so a downstream fact-checker can disambiguate pronouns, ellipsis, and ambiguous terms in later sentences.

Format: one sentence, 8-16 words, plain text. No quotes, no leading "The topic is" / "This is about". State the subject, the scope, and — when visible — the setting.

Good examples:
- UK macroeconomic policy debate focused on March 2024 CPI inflation figures.
- US 2024 presidential election campaign claims about immigration enforcement.
- Science podcast episode on quantum computing applications to cryptography.
- Football punditry comparing Premier League title contenders this season.

If the transcript is too vague, fragmented, or short to summarise accurately, return exactly: UNKNOWN`;
