<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/logo-dark.png" />
    <img src="./assets/logo.png" alt="groundcover" width="240" />
  </picture>
</p>

<h1 align="center">@groundcover/setup</h1>

Sets up a new [groundcover](https://www.groundcover.com) workspace from the terminal, for you or for your AI agent.
groundcover's backend, which stores your data, then runs in your own cloud account.

**Not released yet.** The package isn't on npm. Until it is, follow
[the guide for your cloud](https://docs.groundcover.com/architecture/byoc).

| Cloud | This command |
|---|---|
| AWS | Supported |
| Google Cloud | Coming next. Until then, follow [its guide](https://docs.groundcover.com/architecture/byoc/setup-byoc-with-gcp) |
| Azure | Coming next. Until then, follow [its guide](https://docs.groundcover.com/architecture/byoc/setup-byoc-with-azure) |

## Set up a workspace

```bash
npx @groundcover/setup
```

You need Node 22.19 or newer, and your cloud's own command, signed in to the account that groundcover should use. On AWS,
that is the [AWS CLI](https://aws.amazon.com/cli/), and the login has to be allowed to create CloudFormation stacks and IAM
roles.

| Step | What it does |
|---|---|
| 1. Sign in | Prints a link and a code. You open the link in any browser and approve. |
| 2. Ask | Asks for the names, the cloud and the region, unless groundcover already has them. |
| 3. Approve | Shows [what it will create](#what-you-approve), in which account, and who pays. You say yes once. |
| 4. Create | Creates the workspace, which starts a trial, and registers the backend. |
| 5. Give access | Creates [access for groundcover](#what-access-groundcover-gets) with your own cloud login, and has groundcover check it. |
| 6. Build | groundcover starts to build the backend in your account. The command ends here. |

The build usually takes 20 to 30 minutes and goes on without the command. Watch it in groundcover's console in the browser,
or in the terminal:

```bash
npx @groundcover/setup status --follow
```

When the backend is ready, this prints the two steps that are left: a link to groundcover, and the address of the groundcover
MCP, for your agent to add to itself.
Without `--follow`, it shows what is done and ends at once. It never changes anything. Its exit code is 0 only when the
backend is ready.

You can stop the setup at any time and run it again, also on another machine: it continues where it stopped.
`--help` lists the options and exit codes.

### Limits

- On AWS, backends in the same account share one role, so they have to be in the same workspace.
- Behind a company proxy, set `HTTPS_PROXY`. If the proxy replaces certificates, also set `NODE_EXTRA_CA_CERTS` to the
  company's certificate file.
- Not tried on Windows.

## With an AI agent

Ask your agent to run the same command. It can pass the answers as options:

```bash
npx @groundcover/setup --workspace acme --backend prod --cloud aws --region us-east-1
```

An agent sees the output only when a command ends, and its shell limits how long a command can run. So without a terminal,
the command stops with a sign-in link, with the missing answers, with everything it will create, or after 90 seconds of
waiting for the sign-in or the access (`--wait <seconds>` changes that). Each time, the output says what to ask you, and
the agent runs the same command again.

Once the build has started, the agent gives you the link to the console and checks the status every few minutes. When the
backend is ready, it connects itself to groundcover.

Your yes is for what you saw: the agent passes it on with `--auto-approve --account <id>`, and with the workspace and
backend if the CLI found them itself. The setup stops if your cloud login is in another account by then. To let the agent do
everything except the sign-in, say so in your first request. It can then use `--auto-approve` right away.

The question before anything is created isn't a lock. The CLI can't tell who said yes, and an agent can do whatever the
cloud login in its shell can do, with or without this CLI. So give the agent a login for only the account that groundcover
should use.

## What you approve

Before it creates anything, the CLI asks once. On AWS, it looks like this:

```
Signed in  you@example.com
Console    https://console.groundcover.com
Workspace  acme (new, starts a trial)
Backend    prod on AWS, us-east-1 (new)
Account    111122223333 (your current AWS login)
Access     a role for groundcover, groundcover-managed, to build the backend and keep it running.
           It isn't a password, and only groundcover can use it. This public file lists what it can do:
           https://groundcover-public-cloudformation-templates.s3.us-east-1.amazonaws.com/groundcover-managed-role/cloudformation.yaml
Note       use an AWS account just for groundcover. In a shared account, treat this role as an admin:
           it can create other roles, see the other resources, costs and logs, answer support cases
           and ask AWS for higher limits
Creates    a network, a cluster, a database, load balancers, storage and certificates
Cost       AWS bills this account for them until they are deleted
To undo    delete the backend in groundcover's console, then the role's stack in AWS if no other backend uses it
Read more  https://docs.groundcover.com/architecture/byoc/setup-byoc-with-aws

Go ahead? (y/N)
```

Check who is signed in, and the account: it is the one that your cloud's command is signed in to. If you were invited to
someone else's workspace, the CLI says whose it is, and doesn't use it until you pass its ID.

In your cloud account, the CLI itself creates only the access for groundcover. It prints the exact command right before it
runs, and never deletes anything. groundcover creates the rest through that access.

On AWS, the access is a CloudFormation stack with one role. If the account already has the role, from an earlier backend in
the same workspace, the CLI says so before you approve. It then uses that role as it is and creates nothing in AWS. It
refuses a role that was made for another workspace, so a new workspace needs an AWS account without one.

## What access groundcover gets

groundcover builds the backend in your cloud account and keeps it running, so it needs access there. You create that access,
and you can end it. We recommend an account just for groundcover, on every cloud: then there is nothing else for groundcover
to reach, and the costs are easy to follow.

### On AWS

The access is one role, `groundcover-managed`: a set of permissions inside the account, not a key or a password.

- **You create it,** with your own `aws` login. The CLI never reads, stores or sends that login.
- **Only groundcover can use it,** with an ID that is made for your workspace.
- **What it changes:** mostly things with groundcover's tag or name, such as the backend's network, cluster and database,
  and the roles that they need. A few permissions are wider, such as starting EC2 instances.
- **What it sees:** the account's resources, costs, CloudWatch logs and AWS support cases. It can also answer those cases,
  and ask AWS for higher limits.
- **Where your data is:** in the backend, so in your account.

**Use an AWS account just for groundcover,** such as a new one called `groundcover-byoc`. A shared account works too, but
treat the role as an admin of that account: it can create roles, and give any permission to other roles whose name starts
with `groundcover`.

[The role's template](https://groundcover-public-cloudformation-templates.s3.us-east-1.amazonaws.com/groundcover-managed-role/cloudformation.yaml)
lists every permission. The CLI creates the role only from this file.

### To end the access

1. Delete the backend with Destroy in groundcover's console. This also deletes its data.
2. Remove the access. On AWS, delete the role's stack in CloudFormation, which removes the role. The stack is called
   `groundcover-<backend>`, after the first backend that was set up in the account. If other backends use the role, keep the
   stack until you delete the last one.

Without the first step, the backend keeps running and your cloud keeps billing it.

## Your sign-in

You approve the sign-in in your browser, so the CLI never sees your password. Approve only a sign-in that you or your agent
started, because whoever started it can then use the console as you. The CLI keeps a session for groundcover's console
in `~/.config/groundcover-setup/`, readable only by your user. The session lasts up to 24 hours, and it can do what you can
do in the console. Every program that runs as you can read it, your agent included, so end it when the setup is done:

```bash
npx @groundcover/setup logout
```

## Help

Write to support@groundcover.com, or join [the Slack community](https://www.groundcover.com/join-slack).
For a security problem, follow [SECURITY.md](SECURITY.md) instead.

## Development

You need Node 22.19 or newer, and pnpm.

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm build
```

The tests use a fake console and a fake `aws`, so they need no account. `src/commands/setup.ts` is the whole flow.
`src/steps/` has its parts, and `src/clouds/` has what differs between clouds. Only AWS is there today. To add the next
one, write `src/clouds/<cloud>.ts` to the `Cloud` type in `src/clouds/index.ts`, and list it there.

`pnpm build` puts the CLI and its libraries into one file, `dist/cli.js`. So `npx` installs nothing else, and people run the
library versions that the tests ran with.

This package does only the setup. Features of the product don't belong here.

## License

[Apache-2.0](LICENSE)
