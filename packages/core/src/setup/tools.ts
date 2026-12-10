import { SETUP_MAX_FILE_BYTES, SETUP_MAX_COMMAND_LENGTH, SETUP_MAX_JOB_TIMEOUT_MIN, SETUP_MAX_PLAN_COMMANDS, SETUP_MAX_PLAN_STEPS } from '@infra/shared'
import type { McpToolDef } from '../mcp/protocol'

/** Giữ lời gọi tối đa bấy lâu để chờ lệnh xong / chờ duyệt — client MCP bỏ cuộc sau khoảng một phút. */
export const SETUP_DEFAULT_WAIT_S = 25
export const SETUP_MAX_WAIT_S = 45
/** Trần ký tự output trả cho agent mỗi lần gọi. */
export const SETUP_MAX_RESULT_CHARS = 12_000

const sessionKey = {
  type: 'string',
  description: 'The session key from the message the user gave you for this setup. Required on every setup_* call; without it the session refuses the call.'
}
const hostId = { type: 'string', description: 'Host id of the setup session (from setup_get_task).' }
const jobId = { type: 'string', description: 'Job id returned by setup_run.' }
const SECRETS_NOTE =
  'Never put a real password, token or key in a command or file. Write a placeholder {{secret:name}} instead (name: a letter, then letters, ' +
  'digits or _; e.g. {{secret:db_root_password}}). The user enters or generates the value in Infra Companion; it is filled in on the host ' +
  'only when the command runs, passed through stdin (not the command line), and masked back to the placeholder in every output you see. ' +
  'Use the same name everywhere the same secret is needed. In commands, put the placeholder inside single quotes.'

const waitSeconds = {
  type: 'integer',
  description: `Wait up to this many seconds for the command to finish before returning (default ${SETUP_DEFAULT_WAIT_S}, max ${SETUP_MAX_WAIT_S}).`
}

export const SETUP_TOOLS: readonly McpToolDef[] = [
  {
    name: 'setup_get_task',
    title: 'Get the server setup task',
    description:
      'Return the server setup session the user started in Infra Companion (MCP Installer) and handed to you with a session key: host id and label, operating system, the request ' +
      'the user wrote for you, how commands are approved, the plan status and the commands so far. Call this first. If there is no session, ' +
      'ask the user to start one in Infra Companion.',
    inputSchema: { type: 'object', properties: { session_key: sessionKey }, required: ['session_key'], additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: false }
  },
  {
    name: 'setup_submit_plan',
    title: 'Submit the setup plan',
    description:
      'Send your setup plan before running commands: an ordered list of steps, each with a short title and the exact shell commands you intend ' +
      'to run for it. The user watches progress against these steps. When the session approves by list, the user approves the whole plan once; ' +
      'afterwards setup_run with a command that matches the plan exactly runs without asking again (commands that could lock out SSH, delete ' +
      'data or pipe a downloaded script into a shell still ask). Sending a new plan replaces the old one and needs approval again. ' +
      `Limits: ${SETUP_MAX_PLAN_STEPS} steps, ${SETUP_MAX_PLAN_COMMANDS} commands.`,
    inputSchema: {
      type: 'object',
      properties: {
        session_key: sessionKey,
        host_id: hostId,
        steps: {
          type: 'array',
          description: 'Ordered steps.',
          items: {
            type: 'object',
            properties: {
              title: { type: 'string', description: 'Short step title in the language of the request, e.g. "Install Nginx".' },
              commands: { type: 'array', items: { type: 'string' }, description: 'Exact commands for this step, one per item.' }
            },
            required: ['title', 'commands'],
            additionalProperties: false
          }
        },
        wait_seconds: waitSeconds
      },
      required: ['session_key', 'host_id', 'steps'],
      additionalProperties: false
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false }
  },
  {
    name: 'setup_run',
    title: 'Run a setup command as root',
    description:
      'Run ONE shell command as root on the setup host. The user approves it in the app first (unless it is in an approved plan), and must ' +
      'have the monitoring screen open for it to start. Returns a job id, its status and the output so far; if it is still waiting for approval ' +
      'or still running, call setup_status with the job id (and next_line) until it finishes. Commands run non-interactively with no terminal: ' +
      'always pass -y / --noconfirm, never open editors or pagers, and do one thing per command so the user can follow. ' +
      `Max ${SETUP_MAX_COMMAND_LENGTH} characters. To create or replace a configuration file use setup_write_file instead of echo/tee/sed. ` +
      SECRETS_NOTE,
    inputSchema: {
      type: 'object',
      properties: {
        session_key: sessionKey,
        host_id: hostId,
        command: { type: 'string', description: 'The command line to run as root.' },
        step: { type: 'integer', description: 'Plan step number (1-based) this command belongs to, if you submitted a plan.' },
        timeout_minutes: { type: 'integer', description: `Minutes before the command is stopped (default from the session, max ${SETUP_MAX_JOB_TIMEOUT_MIN}).` },
        wait_seconds: waitSeconds
      },
      required: ['session_key', 'host_id', 'command'],
      additionalProperties: false
    },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true }
  },
  {
    name: 'setup_write_file',
    title: 'Create or replace a file as root',
    description:
      'Create or replace ONE text file on the setup host (a configuration file, a systemd unit, an .env file…) with the full content you give. ' +
      'Infra Companion reads the current file, shows the user exactly what changes (a diff) and writes only after the user approves; ' +
      'file writes always ask, even when the plan was approved. The old file is kept as a backup next to it, owner and permissions are ' +
      'kept (a new file gets root and 0644 unless you pass mode), and nothing is written if the file changed after the user reviewed it. ' +
      'The parent directory must exist (create it with setup_run). Returns a job id like setup_run; follow it with setup_status. ' +
      `Max ${SETUP_MAX_FILE_BYTES} bytes, text only. ` +
      SECRETS_NOTE,
    inputSchema: {
      type: 'object',
      properties: {
        session_key: sessionKey,
        host_id: hostId,
        path: { type: 'string', description: 'Absolute path of the file, e.g. /etc/nginx/conf.d/app.conf.' },
        content: { type: 'string', description: 'The whole new content of the file (not a patch). End it with a newline.' },
        mode: { type: 'string', description: 'Optional permissions in octal, e.g. "0640". Omit to keep the current ones.' },
        step: { type: 'integer', description: 'Plan step number (1-based) this file belongs to, if you submitted a plan.' },
        wait_seconds: waitSeconds
      },
      required: ['session_key', 'host_id', 'path', 'content'],
      additionalProperties: false
    },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false }
  },
  {
    name: 'setup_status',
    title: 'Status and output of a setup command',
    description:
      'Return the status, exit code and new output lines of a job started with setup_run. Pass next_line from the previous answer as from_line ' +
      'to get only new output. Waits up to wait_seconds for the job to finish.',
    inputSchema: {
      type: 'object',
      properties: {
        session_key: sessionKey,
        job_id: jobId,
        from_line: { type: 'integer', description: 'First output line to return (0-based). Use next_line from the previous answer.' },
        wait_seconds: waitSeconds
      },
      required: ['session_key', 'job_id'],
      additionalProperties: false
    },
    annotations: { readOnlyHint: true, openWorldHint: false }
  },
  {
    name: 'setup_stop',
    title: 'Stop a setup command',
    description: 'Stop a running command, or withdraw one that is still waiting for approval.',
    inputSchema: { type: 'object', properties: { session_key: sessionKey, job_id: jobId }, required: ['session_key', 'job_id'], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false }
  },
  {
    name: 'setup_finish',
    title: 'Finish the setup and write the report',
    description:
      'Call when the setup is done. Send a Markdown summary for the report: what was installed and why, the main configuration paths, how to ' +
      'check each service, and anything the user still has to do. Do not put passwords or keys in it. Infra Companion adds the measured part ' +
      '(packages, services, ports, users, changed files and every command) itself, ends the session and takes root access away.',
    inputSchema: {
      type: 'object',
      properties: {
        session_key: sessionKey,
        host_id: hostId,
        summary_markdown: { type: 'string', description: 'Your summary in Markdown, in the language of the request.' }
      },
      required: ['session_key', 'host_id', 'summary_markdown'],
      additionalProperties: false
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false }
  }
]

export const SETUP_INSTRUCTIONS =
  'Exception — server setup (MCP Installer): the setup_* tools run commands as root, but only on the one host of a setup session the ' +
  'user started and only after the user approves them. Use them only when the user asks you to set up a server. ' +
  'The message in which the user hands you the setup gives a session key: pass it as session_key on every setup_* call. ' +
  'When the user starts a setup session in Infra Companion (MCP Installer), call setup_get_task to read their request, ' +
  'send your plan with setup_submit_plan, run each command as root with setup_run (the user approves it in the app and watches the output), ' +
  'write configuration files with setup_write_file (the user reviews the diff), follow long commands with setup_status, and end with ' +
  'setup_finish and a summary. Never put a real password or key in a command or file: write {{secret:name}} and the user supplies the ' +
  'value in the app. Hosts reached through a login script do not support $(...), $? or heredocs in commands.'

export const SETUP_TOOL_NAMES = new Set(SETUP_TOOLS.map((tool) => tool.name))
