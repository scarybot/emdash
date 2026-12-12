# Agent session containers

## Set access for one task

Open **Create Task** and find **Task access** under the task name. Choose **Host**
or a saved Docker or Kubernetes preset. Select **New preset** on Host, or choose
**Duplicate preset** to use an existing preset as a starting point. Change the image,
cluster context, network rules, Kubernetes permissions, AWS role or MCP profiles and
select **Save and use for task**. This adds a reusable preset and leaves the default
and original preset unchanged. Create the task to record the choice.

The first and subsequent local chat and terminal agent conversations in that task
use the selected preset, even if you change the default or another task shares the
same workspace. Choose MCP registrations separately in each conversation.

In **Settings → General → Session containers**, expand **Manage presets** to edit
saved presets and configure AWS session templates. Use **Default for new tasks** to
preselect the next task's access. Tasks store the preset name. Editing a saved preset
changes future launches for all tasks that use it. Renaming or deleting it blocks
those launches until the original name is restored. Existing processes keep their
current permissions. Older tasks and automations without a saved selection continue
using the default at launch.

Use a trusted macOS or Linux desktop. Disable tmux. SSH hosts, ordinary terminals,
lifecycle scripts, the editor, Git operations and host-side provider discovery still run
in their existing environments. Review workspace scripts before activating a task.
A writable worktree is a path back to anything that subsequently runs its contents.
Use a dedicated worktree and keep credentials, sockets and sensitive configuration out
of it. Containers are one layer of isolation.

## Docker

Use a local Docker daemon running Linux containers. Build the examples from this directory
or supply equivalent trusted images. Pin reviewed image digests for shared use.

```sh
docker build -f Agent.Dockerfile -t emdash-agent:local .
docker build -f Firewall.Dockerfile -t emdash-firewall:local .
```

The example agent image contains Codex and its ACP adapter. Emdash must also detect the
provider on the desktop. To use another provider, install its CLI in the image with the
same executable name. For chat, configure **ACP commands** with an array of arguments
per provider ID, for example `{"codex":["codex-acp"]}`. The image needs a POSIX shell,
sleep, cat, mkdir, a writable /tmp and support for the caller's numeric UID.
Set provider authentication in Emdash and list the required variable names in the
preset. For a hosted provider, allow its network destinations. An offline preset needs
a provider that can work offline.

Docker mounts just the current workspace at its absolute path. A linked worktree's
parent Git database remains outside that mount, so use Emdash's Git UI for those
operations. The home directory is ephemeral. Provider history stored there, login state
and native resume handles may be lost on stop, idle eviction or restart. Host shell
setup, TUI hook callbacks and host Git credential helpers are unavailable inside the
container.

## Choose MCP servers for a conversation

After selecting a container preset in **Create Task**, or when adding a conversation,
choose the agent. **MCP servers** lists that agent's enabled registrations. Search
the list by server or profile when it has more than four servers. Open a server's
menu to browse or search its profiles. **Turn all off** clears the selection.
Each starts **Off**. Choose **Original** to share a registration including its configured
credentials, or choose one named profile per registration. This choice applies only
to the new conversation. It grants no extra network access. Allow the destination in
the preset first. Host and SSH sessions keep their existing provider behavior.

For example, to use a single Grafana stdio registration across two clusters:

1. Register the `grafana` server for Codex. Install its command in the agent image.
   Keep cluster URLs and secrets out of command arguments, which all profiles reuse.
2. In **Settings → General → Session containers → Manage presets**, edit the selected
   preset. Under **MCP profiles**, select **Add profile from server**. Search for
   Grafana and choose the Codex registration. Name the profile **staging**.
   Select the suggested keys or use **Add mapping**. Map `GRAFANA_URL` to
   `MCP_STAGING_URL` and `GRAFANA_SERVICE_ACCOUNT_TOKEN` to `MCP_STAGING_TOKEN`.
   Duplicate the profile, name the copy **production**, and change both host
   variables to the production names. Save the preset. To reuse an existing
   connection elsewhere, choose **Copy profile from another preset**. Copies
   can be edited independently.
3. Make `MCP_STAGING_URL`, `MCP_STAGING_TOKEN`, `MCP_PRODUCTION_URL` and `MCP_PRODUCTION_TOKEN`
   available in the desktop user shell environment and restart Emdash. Keep these
   names out of the preset's forwarded variables.
4. Choose **staging** in one conversation and **production** in another. Each profile
   replaces the entire registered environment. Use **Duplicate** to add another cluster.

For HTTP or SSE registrations, the form asks for a variable holding the full endpoint
URL. Map each header to its host variable, such as `Authorization` to `MCP_GRAFANA_AUTH`.
The source variable contains the complete header value, including any Bearer prefix.

Emdash saves the preset, registration and profile names with the conversation and resolves
their current values on launch. Keep their meanings stable across edits. A missing profile,
disabled registration, missing variable or missing task preset blocks the selected launch.
Chat requires adapter support for the selected transports. Terminal agents receive native
configuration files under their temporary home. Configured tools and agents can read the
credentials they receive. Provider-specific files in an image or workspace may independently
enable other tools. Review those files before starting a session.

## Networking and Kubernetes

The default Docker preset uses no network. Networked Docker sessions share a fresh
network namespace with a helper. Pods run the same firewall in an init container.
The firewall image needs sh, sleep, awk, iptables and ip6tables. Only the firewall
setup process needs NET_ADMIN. A failed firewall command aborts launch.

- Outbound IPv4 starts denied. Enter comma-separated CIDRs to allow all ports to those
  networks. Internet access excludes common private, link-local and reserved ranges.
  Explicit CIDRs can open private destinations. The metadata address 169.254.169.254
  stays blocked. Non-loopback IPv6 stays blocked.
- Networked sessions also allow TCP and UDP port 53 to configured DNS resolvers.
  DNS can carry data. This policy controls IP destinations, not domains, ingress or
  traffic relayed by allowed peers. Verify the cluster's networking implementation
  preserves pod firewall rules and exposes ClusterIPs before service translation.
- Use **Load kubeconfig contexts** and choose the context explicitly. All kubectl
  commands include that context. Provide a dedicated namespace that permits the
  NET_ADMIN init container and a PVC that already mirrors the local workspace root.
  For example, local root `/work` and session `/work/task1` mount PVC subdirectory
  `task1` at `/work/task1`. UID 1000 needs write access. Emdash does no file copying.
  Both images must be available to the cluster.
- Enter services as `frontend/web, data/cache`. At startup Emdash resolves each
  IPv4 ClusterIP and allows its declared TCP and UDP ports. Headless services and
  ExternalName services are unsupported. Restart after service IP changes.
- No API grants means no automatic service account token mount. **Add read-only pods
  grant** inserts an editable rule. Use the empty group for core resources. For example,
  `[{"namespace":"staging","group":"apps","resources":["deployments"],"verbs":"read"}]`
  grants get, list and watch. Replace `"read"` with a verb array for custom rules.
  API access also allows the default Kubernetes API service. Include a client in the
  image that uses in-cluster authentication.
- **Grant cluster-admin** binds the session account to cluster-admin. This permits
  cluster-wide changes and can defeat isolation. Use a disposable cluster. Existing
  grants to service account groups also apply. The desktop identity needs permission
  to look up services, manage the pod, exec into it, manage service accounts and
  create and delete the requested roles and bindings in their target namespaces.

## AWS

Install aws-vault and configure its prompt driver for noninteractive subprocesses.
A profile alone requests temporary credentials using `aws-vault export --format=json`.
A named template runs AWS CLI v2 STS AssumeRole under aws-vault with the template's
role ARN and inline session policy for one hour. The source profile must be able to
assume that role. The role and session policy both limit permissions. Check resource
policies and role trust separately. See [AWS AssumeRole](https://docs.aws.amazon.com/cli/latest/reference/sts/assume-role.html).

Expand **AWS session templates**, add a sample, replace the role ARN and edit the
action and resource arrays. Select that template in the preset. Only the resulting
temporary credentials go to the container. They arrive over stdin in a private file
in /tmp and expire without automatic refresh. Use trusted images, clusters and
operators. Anyone with exec access can read session credentials. Allow the required
AWS endpoints separately.

## Cleanup and limits

Settings live under desktop user data in `session-containers.json`. An absent file
means host mode. Invalid settings block new launches. A container startup error never
retries the launch directly on the host. The 24-hour container lifetime caps orphaned
processes. Normal exit and failed provisioning trigger best-effort cleanup. After a
crash, timeout or connectivity loss, check for orphaned `emdash-<uuid>` containers,
pods, service accounts, roles and bindings, especially ClusterRoleBindings. Pod
expiration alone does not delete RBAC objects.
