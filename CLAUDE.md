@AGENTS.md
@docs/MIGRATION_RULES.md

# Claude Code notes

- AGENTS.md and docs/MIGRATION_RULES.md (imported above) are the single source of truth. Do not duplicate rules here. Edit those files instead.
- The Expo plugin is enabled in `.claude/settings.json`. Use its skills for Expo SDK questions rather than relying on memory, because Expo APIs change every SDK.
- When porting a web screen, follow docs/MIGRATION_RULES.md §3 in order: model → hook → UI → route → verify → report.
- Finish every task that edits files with the 3-part report (docs/MIGRATION_RULES.md §10).
