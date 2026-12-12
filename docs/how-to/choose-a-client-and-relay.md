---
sidebar_position: 3
---

# Choose a room client and relay

The **room client** displays the shared conversation in the browser. The **relay** carries encrypted messages between the client and the host. By default, guest links open the GitHub Pages client and use the Pyratz Labs relay.

For [quick setup with Codex or Claude Code](bring-an-external-agent#join-with-codex-or-claude-code-on-mac), guests need **both** the Pyratz Labs client and relay at `paseo-rooms.pyratz.com`. Other combinations offer **Other ways to connect** on desktop.

## Supported combinations

| Relay             | Room client                        | When to choose it                                                                                                                                                                  |
| ----------------- | ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pyratz Labs relay | GitHub Pages client                | The default. The browser client is independently published at `pyratzlabs.github.io/paseo-rooms/`.                                                                                 |
| Pyratz Labs relay | Pyratz Labs client                 | Choose this combination for **Copy command** and the in-room session picker.                                                                                                       |
| Pyratz Labs relay | Your client                        | Select **Custom client** and enter an HTTPS origin that serves a compatible Paseo Rooms client.                                                                                    |
| Your relay        | Your client                        | Select both custom endpoints and supply a host registration key only if your relay requires one.                                                                                   |
| Your relay        | GitHub Pages or Pyratz Labs client | Useful when you want to operate routing infrastructure while continuing to use one of the published clients. The client asks for confirmation before connecting to a custom relay. |

All public combinations require HTTPS for the client and WSS for the relay.
For development on one laptop only, HTTP and WS are accepted for `localhost`,
`127.0.0.1`, and `[::1]`.

## Configure a new link in Paseo

1. In the agent’s **Share session** panel, open **Advanced settings**.
2. Under **Open room with**, select **GitHub Pages**, **Pyratz Labs**, or
   **Custom client**. For a custom client, enter its base URL (a deployment path is supported), for example
   `https://rooms.example.com`.
3. Under **Relay for new links**, keep the Pyratz Labs default or enter your
   relay origin, for example `wss://relay.example.com`.
4. Keep **Automatic discovery** selected. The hosted Pyratz Labs relay needs
   no key. If a private relay requires one, enter the key supplied by its
   operator. Guests never receive that key.
5. Create the link. A custom-relay invite asks the browser participant to
   confirm the relay endpoint before opening the encrypted channel.

Enter just the relay origin, such as `wss://relay.example.com`. Omit the `/host` path.

## Use an existing room

Changing **Open room with** updates the URLs shown under **Active links**. Select **Copy link** again to send a guest the same room in the selected client. Previously sent URLs still open their original client. Changing the relay requires a new room.

**Open as host** uses the Pyratz Labs client regardless of the guest client. This option requires the Pyratz Labs relay. On a custom relay, use **Manage room agents** in Paseo.

## Trust and operational boundaries

The invitation includes the relay origin and a secret after `#`. Browsers omit that fragment from HTTP requests. Anyone with the complete link can join and answer supported questions, so share it only with trusted teammates.

Selecting a separately operated client can improve auditability because the
relay operator no longer controls the first page load. It does not make an
untrusted client safe, and it does not hide routing metadata such as route IDs,
timing, and ciphertext sizes from the relay. Read [Security and privacy](../explanation/security-and-privacy)
for the precise guarantees and limitations.

The GitHub preset includes `/paseo-rooms` in its client URL. Keep this prefix
when configuring it as a custom client. Saved GitLab preset choices migrate
to GitHub, while deliberately custom URLs remain unchanged. See
[Publish the GitHub Pages client](publish-github-pages) for deployment details.
