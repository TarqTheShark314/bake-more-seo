/**
 * Weekly rank passes n8n sends for one unfinished project.
 * `n8n/weekly-ranks.workflow.json` retries while `attempt` is still below this value, then stops.
 */
export const MAX_ATTEMPTS = 12;
