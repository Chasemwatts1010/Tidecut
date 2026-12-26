// Push alert wording, listed here so it's translated with the rest of the app. The server writes the
// alerts from the same templates (tidecut/alert_text.py) in the language and units this phone registers.

import { tk } from './i18n';

export const ALERT_TEMPLATES = [
  tk('Storm surf at {{beach}}'),
  tk('Surf builds to {{peak}} by {{day}}, then calms. Best window: {{window}} (low tide {{low}}, score {{score}}/10).'),
  tk('Surf builds to {{peak}} ({{multiple}}x normal) by {{day}}, then calms. Best window: {{window}} (low tide {{low}}, score {{score}}/10).'),
  tk('Great detecting tomorrow at {{beach}}'),
  tk('Score {{score}}/10. Best window {{window}} (low tide {{low}}, {{height}}).'),
  tk('Monday'), tk('Tuesday'), tk('Wednesday'), tk('Thursday'), tk('Friday'), tk('Saturday'), tk('Sunday'),
] as const;
