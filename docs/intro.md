---
sidebar_position: 1
slug: /
title: Paseo Rooms Manual
description: Install the plugin, share a live coding session, and manage guest access.
hide_title: true
hide_table_of_contents: true
---

import Link from "@docusaurus/Link";

<div className="rooms-manual-overview">
  <header className="rooms-manual-hero">
    <h1>Paseo Rooms Manual</h1>
    <p>Install the plugin, share a live coding session, and manage guest access.</p>
  </header>

  <section className="rooms-manual-start" id="start-with-a-real-session" aria-labelledby="rooms-start-heading">
    <div className="rooms-manual-start-copy">
      <p className="rooms-manual-kicker">Start here</p>
      <h2 id="rooms-start-heading">Share a live coding session.</h2>
      <p>Bring teammates or clients into an existing Paseo session. They can follow the conversation and give feedback in their browser while the workspace stays with the host.</p>
      <Link className="rooms-manual-cta" to="/docs/how-to/install-the-plugin">Install the plugin <span aria-hidden="true">→</span></Link>
    </div>
    <ol className="rooms-manual-steps">
      <li><strong>Install</strong><span>Add Paseo Rooms on the machine that runs Paseo.</span></li>
      <li><strong>Share</strong><span>Open <b>Share session</b> from the conversation you want to share.</span></li>
      <li><strong>Collaborate</strong><span>Send the invite so guests can follow the work and respond.</span></li>
    </ol>
  </section>

  <section className="rooms-manual-next" aria-labelledby="rooms-next-heading">
    <h2 id="rooms-next-heading">Already installed?</h2>
    <p><Link to="/docs/tutorials/share-your-first-room"><strong>Share your first room</strong></Link> or <Link to="/docs/how-to/manage-share-links"><strong>manage an existing invitation</strong></Link>.</p>
  </section>

  <section className="rooms-manual-tasks" aria-labelledby="rooms-tasks-heading">
    <h2 id="rooms-tasks-heading">What are you working on?</h2>
    <div className="rooms-manual-task-grid">
      <Link to="/docs/tutorials/share-your-first-room"><strong>Share your first room</strong><span>Invite a guest, send a message or image, and answer questions together.</span></Link>
      <Link to="/docs/how-to/manage-share-links"><strong>Manage invitation links</strong><span>Find a current invitation, revoke access, or recover from a disconnect.</span></Link>
      <Link to="/docs/how-to/choose-a-client-and-relay"><strong>Choose a client and relay</strong><span>Decide where guests open the room and how they connect to the host.</span></Link>
      <Link to="/docs/explanation/security-and-privacy"><strong>Understand room access</strong><span>See what an invitation grants and how the host controls access.</span></Link>
    </div>
  </section>
</div>

## What you can do today

- **Join an existing conversation.** History loads from Paseo and new replies stream to everyone in the room.
- **Contribute in context.** Send attributed messages and answer supported structured questions and approvals. A display name helps the conversation; it does not verify identity.
- **Share an image.** Attach or paste a still PNG, JPEG, or WebP in an encrypted room. The agent and other room participants can see it.
- **Read the output together.** Markdown tables and Mermaid diagrams render in the room.
- **End access.** Revoke a link from the host's **Share session** panel.

The plugin supports **Paseo 0.20.3 and later 0.20.x releases**. A host needs Paseo and the plugin; collaborators need a compatible browser and the complete invitation link. Rooms is an open-source experiment, not a managed team identity or permissions service.

![A live room shows two participants in the left rail and an agent question about a workshop waitlist.](/img/examples/gather-planning-room-v5.png)

_Illustrative demo in the actual Rooms UI, using a fictional app and participants._

Creating a link does not start a new agent: it shares the selected session. The hosted relay uses automatic discovery and does not require a registration key.

## How the pieces fit

<div className="rooms-diagram" role="region" aria-label="Shared conversation diagram; scroll horizontally on small screens" tabIndex={0}>
  <img src="/docs/img/diagrams/shared-conversation.svg" alt="Without Rooms, the host copies messages between an agent and a teammate. With Rooms, both people contribute to one shared conversation." />
</div>

<p className="rooms-diagram-hint">Scroll sideways to explore the diagram, or open it full-size below.</p>

[Open the full diagram](/img/diagrams/shared-conversation.svg).

The plugin runs a local room runtime beside Paseo. It connects outward to a relay; browser participants establish encrypted channels through that relay to the host. The default browser client is published separately on GitHub Pages. The relay routes traffic rather than storing a conversation database.

A room link grants conversation controls for one agent, not a general connection to the Paseo daemon. **Participants can still influence what that agent does with its host-side tools.** Invite people you would trust to contribute to that session, and keep the agent's permissions appropriate to the task.

Read [Architecture](explanation/architecture) for the visual overview and [Security and privacy](explanation/security-and-privacy) for the trust boundaries. [The protocol reference](protocol-v2) defines the wire format.

## What comes next

We are exploring whether the same shared context can help distinct agents collaborate under human supervision. A browser-mediated self-message test worked; that is a transport experiment, not a shipped multi-agent coordinator. See [Why Rooms, and what comes next](explanation/why-rooms).
