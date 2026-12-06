> Logs are deleted automatically after 14 days. A search only returns logs that are still stored.

An empty search uses warnings from the last 7 days (`level:warn` plus a `date` range). Text matches are case-insensitive and match any part of the value. A word with no key searches the label.

### Keys

| Key        | Example                       | What it matches                                                                                |
| ---------- | ----------------------------- | ---------------------------------------------------------------------------------------------- |
| `id`       | `id:0192ab`                   | Log id. A partial id is enough. Regular expressions are not supported.                         |
| `date`     | `date:2024-01-01..2024-01-15` | When the log was written. A day, month, or year covers that whole period.                      |
| `label`    | `label:"unable to save"`      | The log message. This is the default key, so `unable` searches the label too.                  |
| `level`    | `level:error`                 | `FATAL`, `ERROR`, `WARN`, `INFO`, `DEBUG`, `TRACE`, or `OFF`. `level:ALL` matches every level. |
| `username` | `username:"Ada Lovelace"`     | The user who triggered the log.                                                                |
| `userId`   | `userId:0192ab`               | That user's id.                                                                                |
| `routeId`  | `routeId:"/(app)/characters"` | The route that produced the log, such as `/(app)/admin/logs`.                                  |

More `date` examples: `date:2024-06-01`, `date:2024-06`, `date:2024`, `date>=2024-01-01`, and `date>=2024-01-01 12:00`.

### Syntax

| Syntax                                         | Description                                                                                                                                                                                                |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `word`                                         | Searches the label.                                                                                                                                                                                        |
| `key:word`                                     | Searches that key.                                                                                                                                                                                         |
| `"a phrase"`                                   | Searches the label for the whole phrase.                                                                                                                                                                   |
| `key:"a phrase"`                               | Searches that key for the whole phrase.                                                                                                                                                                    |
| `/regex/`                                      | Case-insensitive regular expression against the label.                                                                                                                                                     |
| `key:/regex/`                                  | Same, for `label`, `level`, `username`, `userId`, or `routeId`.                                                                                                                                            |
| `date=2024-01-01`<br>`date>=2024-01-01 12:00`  | Comparison on `date`. Operators are `=`, `>`, `<`, `>=`, and `<=`. `=` on a day, month, or year covers that whole period. `>=` and `<` use its start. `>` and `<=` use its end. A time is matched exactly. |
| `date:2024-01-01..2024-01-15`                  | Inclusive range. `date:2024-01..2024-06` and `date:2024..2025` cover whole months or years.                                                                                                                |
| `AND`, `&`<br>`OR`, `\|`                       | Require both conditions, or either condition. Adjacent terms default to `AND`.                                                                                                                             |
| `level:error (username:ada OR username:grace)` | Group terms with parentheses. Groups can be nested.                                                                                                                                                        |
| `-`<br>`!`                                     | Exclude a term or a group. Examples: `-level:debug`, `!"timed out"`, `-(level:trace OR level:debug)`.                                                                                                      |

Dates use these [ISO 8601](https://en.wikipedia.org/wiki/ISO_8601) forms. A time is interpreted in UTC:

- `YYYY-MM-DD[T| ]HH:mm(:ss(.sss))(Z)` — seconds, milliseconds, and `Z` are optional
- `YYYY-MM-DD[T| ]HH:mm(:ss(.sss))(+HH:mm)` or with a minus offset — seconds and milliseconds are optional
- `YYYY-MM-DD`
- `YYYY-MM`
- `YYYY`

## Combined

- `level:error username:ada` — errors triggered by Ada
- `level:warn date:2024-06 routeId:"/(app)/characters"` — June warnings from the characters route
- `label:/timeout/ -level:debug` — labels matching `timeout`, excluding debug
- `(level:error OR level:fatal) date>=2024-01-01` — errors and fatal logs since the start of 2024
