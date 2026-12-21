# P85 Claude native workflow display and stop (automation-39), second pass (feat/parity-p85-rest)

Built in this pass:
- automation-39 (missing parts): a "Workflow started" block in the coding transcript (WorkflowBlock.tsx, from a structured note event `workflow` logged at task_started of a local_workflow task); agents the script launches (no parent_task_id, no launching tool call, exactly one live workflow) are grouped under it; "Script" shows the Workflow call's inline script or the persisted .js file (new owner route GET /api/claude-code/sessions/:id/workflow-script, .js only, realpath inside the session folder or Claude config dir, 256 KB cap); "Stop entire workflow" stays on the existing stopTask control and the session keeps running. Workflow tool input scripts are now kept up to 64 KB in the event (capEventInput).
- First pass already had: CodeTask.workflow/parentId, Tasks list row with Stop entire workflow.

Left out: none.
Settings added: none.
Test: server/src/plugins/claude-code/workflowtask.test.ts (block event, grouping, script read, path containment).
QA later: run a real Claude Code Workflow; check the block, grouped agents, Script, and that Stop entire workflow ends only the workflow. The grouping rule for agents is a heuristic (SDK gives them no parent).
