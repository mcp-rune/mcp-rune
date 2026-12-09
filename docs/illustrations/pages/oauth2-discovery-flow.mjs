// pages/oauth2-discovery-flow.mjs
//
// Authoring source for the oauth2-discovery-flow guide's illustration.
// One figure: the OAuth2 handshake across three actors, rendered as a
// phased sequence diagram. The MCP server answers only for itself; the
// client discovers and talks to the auth server directly.

import { colors, text, rect, line, svg } from '../illus.mjs'

// Build the OAuth2 discovery sequence diagram.
function buildFlowFigure() {
  // Canvas — matches the pilot's 860×690 viewBox.
  const width = 860
  const height = 690

  const altText =
    'OAuth2 discovery sequence between Client, MCP Server, and Auth ' +
    'Server. The client posts to /mcp without a token and gets a 401 ' +
    'with a WWW-Authenticate header (RFC 9728). It fetches the ' +
    'protected-resource metadata from the MCP server, which names the ' +
    'auth server as issuer, then fetches the authorization-server ' +
    'metadata from the auth server itself, at the well-known URL with the ' +
    'suffix inserted before the issuer path (RFC 8414), and checks that its ' +
    'issuer equals the URL it was discovered from. The client uses a ' +
    'pre-registered client_id or a Client ID Metadata Document URL, ' +
    'authorizes with PKCE and the resource parameter (RFC 6749/8707), ' +
    'exchanges the code at the auth server for tokens, then calls /mcp ' +
    'with a Bearer token; the MCP server introspects it and serves MCP tools.'

  // The three lifeline x-coordinates: client (left), MCP server
  // (middle), auth server (right). Used by every message row below.
  const clientX = 150
  const mcpX = 460
  const authX = 760
  // Mid-point between client and MCP — anchors centred message labels.
  const midX = 305

  let body = ''

  // ----- Lifelines (three vertical dashed rules) -----------------------
  body += line(clientX, 104, clientX, 676, {
    stroke: colors.panelStroke,
    dash: '2 5'
  })
  body += line(mcpX, 104, mcpX, 676, {
    stroke: colors.panelStroke,
    dash: '2 5'
  })
  body += line(authX, 104, authX, 676, {
    stroke: colors.panelStroke,
    dash: '2 5'
  })

  // ----- Actor labels at the top --------------------------------------
  body += rect(104, 74, 92, 28, {
    radius: 8,
    fill: colors.panelHead,
    stroke: colors.lineSoft
  })
  body += text(clientX, 92, 'Client', {
    size: 12,
    fill: colors.ink,
    anchor: 'middle'
  })
  // MCP server is highlighted in accent — it's the actor the guide is
  // about.
  body += rect(404, 74, 112, 28, {
    radius: 8,
    fill: colors.accent,
    fillOpacity: 0.14,
    stroke: colors.accent,
    strokeOpacity: 0.45
  })
  body += text(mcpX, 92, 'MCP Server', {
    size: 12,
    fill: colors.accentSoft,
    anchor: 'middle'
  })
  body += rect(708, 74, 104, 28, {
    radius: 8,
    fill: colors.panelHead,
    stroke: colors.lineSoft
  })
  body += text(authX, 92, 'Auth Server', {
    size: 12,
    fill: colors.ink,
    anchor: 'middle'
  })

  // ----- Phase-band helper --------------------------------------------
  // A thin dashed rule across the canvas with a small caps-label pill
  // centred over the MCP lifeline. Marks the start of each RFC stage.
  function phaseBand(y, label, pillX, pillW) {
    let result = line(28, y, 832, y, {
      stroke: colors.frameStroke,
      dash: '1 5'
    })
    result += rect(pillX, y - 9, pillW, 18, {
      radius: 9,
      fill: colors.frame
    })
    result += text(mcpX, y + 4, label, {
      size: 10,
      fill: colors.inkDim,
      anchor: 'middle',
      letterSpacing: '0.06em'
    })
    return result
  }

  // ----- Message-row helpers ------------------------------------------
  // Solid right-going arrow (client → MCP).
  function clientToMcp(y) {
    let result = line(clientX + 8, y, mcpX - 8, y, {
      stroke: colors.accent,
      strokeWidth: 1.6
    })
    result += `<path d="M${mcpX - 12} ${y - 4} L${mcpX} ${y} L${mcpX - 12} ${y + 4} Z" fill="${colors.accent}"></path>`
    return result
  }
  // Dashed left-going reply (MCP → client).
  function mcpToClient(y) {
    let result = line(mcpX - 8, y, clientX + 8, y, {
      stroke: colors.inkDim,
      strokeWidth: 1.4,
      dash: '5 4'
    })
    result += `<path d="M${clientX + 12} ${y - 4} L${clientX} ${y} L${clientX + 12} ${y + 4} Z" fill="${colors.inkDim}"></path>`
    return result
  }
  // Solid right-going arrow (MCP → auth).
  function mcpToAuth(y) {
    let result = line(mcpX + 10, y, authX - 10, y, {
      stroke: colors.lineMid,
      strokeWidth: 1.3
    })
    result += `<path d="M${authX - 14} ${y - 4} L${authX - 2} ${y} L${authX - 14} ${y + 4} Z" fill="${colors.inkFaint}"></path>`
    return result
  }
  // Solid right-going arrow (client → auth), crossing the MCP lifeline.
  function clientToAuth(y) {
    let result = line(clientX + 8, y, authX - 8, y, {
      stroke: colors.accent,
      strokeWidth: 1.6
    })
    result += `<path d="M${authX - 12} ${y - 4} L${authX} ${y} L${authX - 12} ${y + 4} Z" fill="${colors.accent}"></path>`
    return result
  }
  // Dashed left-going reply (auth → client).
  function authToClient(y) {
    let result = line(authX - 8, y, clientX + 8, y, {
      stroke: colors.inkDim,
      strokeWidth: 1.4,
      dash: '5 4'
    })
    result += `<path d="M${clientX + 12} ${y - 4} L${clientX} ${y} L${clientX + 12} ${y + 4} Z" fill="${colors.inkDim}"></path>`
    return result
  }
  // Both-tipped arrow (MCP ↔ auth — drawn as MCP→auth with an extra
  // incoming tip on the MCP side).
  function mcpProxiedAuth(y) {
    let result = mcpToAuth(y)
    result += `<path d="M${mcpX + 14} ${y - 4} L${mcpX + 2} ${y} L${mcpX + 14} ${y + 4} Z" fill="${colors.inkFaint}"></path>`
    return result
  }

  // ===== Phase 1 — Discovery · 401 =====================================
  body += phaseBand(128, 'DISCOVERY · 401', 392, 136)

  body += text(midX, 150, 'POST /mcp  (no token)', {
    size: 11,
    fill: colors.inkSoft,
    anchor: 'middle'
  })
  body += clientToMcp(158)

  // 401 reply — uses an inline <tspan> so the RFC ref is rendered
  // dimmer than the rest of the label.
  body += `<text x="${midX}" y="182" font-size="11" fill="${colors.inkMuted}" text-anchor="middle" xml:space="preserve">`
  body += `401 · WWW-Authenticate: Bearer <tspan fill="${colors.inkDim}">· RFC 9728</tspan></text>`
  body += mcpToClient(190)

  // ===== Phase 2 — Metadata discovery ==================================
  body += phaseBand(214, 'METADATA DISCOVERY', 376, 168)

  body += `<text x="${midX}" y="234" font-size="11" fill="${colors.inkSoft}" text-anchor="middle" xml:space="preserve">`
  body += `GET protected-resource metadata <tspan fill="${colors.inkDim}">· 9728</tspan></text>`
  body += clientToMcp(242)

  body += text(midX, 260, '{ resource, authorization_servers }', {
    size: 11,
    fill: colors.inkMuted,
    anchor: 'middle'
  })
  body += mcpToClient(268)

  // Centred over the whole client → auth span.
  const spanX = (clientX + authX) / 2

  body += `<text x="${spanX}" y="286" font-size="11" fill="${colors.inkSoft}" text-anchor="middle" xml:space="preserve">`
  body += `GET {origin}/.well-known/oauth-authorization-server{path} <tspan fill="${colors.inkDim}">· 8414 §3.1</tspan></text>`
  body += clientToAuth(294)

  body += text(spanX, 312, '{ issuer, endpoints } · issuer equals the URL it was discovered from', {
    size: 11,
    fill: colors.inkMuted,
    anchor: 'middle'
  })
  body += authToClient(320)

  // ===== Phase 3 — Client registration =================================
  body += phaseBand(340, 'CLIENT REGISTRATION', 376, 168)

  body += rect(176, 362, 568, 26, {
    radius: 7,
    fill: colors.band,
    stroke: colors.frameStroke
  })
  body += text(
    mcpX,
    379,
    "client_id: pre-registered, or the URL of the client's own metadata document",
    { size: 10.5, fill: colors.inkMuted, anchor: 'middle' }
  )

  // ===== Phase 4 — Authorization · PKCE ================================
  body += phaseBand(418, 'AUTHORIZATION · PKCE', 372, 176)

  body += `<text x="${spanX}" y="440" font-size="11" fill="${colors.inkSoft}" text-anchor="middle" xml:space="preserve">`
  body += `GET authorization_endpoint <tspan fill="${colors.inkDim}">· 6749 + PKCE + 8707 resource</tspan></text>`
  body += clientToAuth(448)

  // Interstitial note — the user authenticates on the auth server.
  body += rect(176, 466, 568, 26, {
    radius: 7,
    fill: colors.band,
    stroke: colors.frameStroke
  })
  body += text(
    mcpX,
    483,
    'user authenticates on auth server → redirect to the client with code + iss',
    { size: 10.5, fill: colors.inkMuted, anchor: 'middle' }
  )

  // ===== Phase 5 — Token exchange ======================================
  body += phaseBand(512, 'TOKEN EXCHANGE', 386, 148)

  body += `<text x="${spanX}" y="534" font-size="11" fill="${colors.inkSoft}" text-anchor="middle" xml:space="preserve">`
  body += `POST token_endpoint <tspan fill="${colors.inkDim}">· code_verifier + resource</tspan></text>`
  body += clientToAuth(542)

  body += text(spanX, 566, '{ access_token, refresh_token }', {
    size: 11,
    fill: colors.inkMuted,
    anchor: 'middle'
  })
  body += authToClient(574)

  // ===== Phase 6 — Authenticated requests ===============================
  body += phaseBand(598, 'AUTHENTICATED REQUESTS', 368, 184)

  body += text(midX, 620, 'POST /mcp + Authorization: Bearer', {
    size: 11,
    fill: colors.inkSoft,
    anchor: 'middle'
  })
  body += clientToMcp(628)
  body += text(610, 620, 'introspect (cached)', {
    size: 10.5,
    fill: colors.inkDim,
    anchor: 'middle'
  })
  body += mcpProxiedAuth(628)

  // Final teal reply — each request judged.
  body += text(midX, 652, 'Each request judged · MCP tools served', {
    size: 11,
    fill: colors.teal,
    anchor: 'middle'
  })
  body += line(mcpX - 8, 660, clientX + 8, 660, {
    stroke: colors.tealDeep,
    strokeWidth: 1.5,
    dash: '5 4'
  })
  body += `<path d="M${clientX + 12} 656 L${clientX} 660 L${clientX + 12} 664 Z" fill="${colors.teal}"></path>`

  const rendered = svg(width, height, 'OAUTH2 DISCOVERY · RESOURCE SERVER FLOW', body, {
    alt: altText
  })

  return { svg: rendered, alt: altText }
}

export const flow = buildFlowFigure()
export default flow
