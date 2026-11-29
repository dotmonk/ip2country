import Component, { html } from "janus-elements";
import "janus-elements/ui/base-theme";
import "janus-elements/ui/button";
import "janus-elements/ui/card";
import "janus-elements/ui/field";
import "janus-elements/ui/number-input";
import "janus-elements/ui/select";
import MapPinIcon from "janus-elements/ui/icons/map-pin";
import SunIcon from "janus-elements/ui/icons/sun";
import MoonIcon from "janus-elements/ui/icons/moon";
import DayNightIcon from "janus-elements/ui/icons/day-night";

import { ensureGreenTheme } from "./theme.js";
import {
  ALL_COUNTRIES,
  loadCountryOptions,
  loadMeta,
  randomIpsForCountry,
  resolveIpsBulk,
} from "./lookup.js";
import { CountryMap } from "./map.js";

ensureGreenTheme();

const countryMap = new CountryMap();

const shellStyle = {
  maxWidth: "760px",
  margin: "0 auto",
  padding: "32px 20px 64px",
};

const brandRowStyle = {
  display: "flex",
  alignItems: "center",
  gap: "16px",
  marginBottom: "8px",
};

const formRowStyle = {
  display: "flex",
  flexDirection: "column",
  gap: "12px",
  marginTop: "8px",
};

const sampleRowStyle = {
  display: "flex",
  flexWrap: "wrap",
  gap: "10px",
  alignItems: "flex-end",
};

const textareaStyle = {
  width: "100%",
  minHeight: "120px",
  boxSizing: "border-box",
  resize: "vertical",
  padding: "10px 12px",
  borderRadius: "var(--janus-radius)",
  border: "1px solid var(--janus-border)",
  background: "var(--janus-raised)",
  color: "var(--janus-text)",
  fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
  fontSize: "0.85rem",
  lineHeight: "1.45",
};

const resultGridStyle = {
  display: "grid",
  gridTemplateColumns: "auto 1fr",
  gap: "16px 20px",
  alignItems: "start",
};

const flagStyle = {
  width: "72px",
  height: "48px",
  objectFit: "cover",
  borderRadius: "4px",
  border: "1px solid var(--janus-border)",
  background: "var(--janus-raised)",
};

const codeBlockStyle = {
  display: "block",
  padding: "10px 12px",
  borderRadius: "var(--janus-radius)",
  background: "var(--janus-raised)",
  border: "1px solid var(--janus-border)",
  fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
  fontSize: "0.8rem",
  overflowX: "auto",
  whiteSpace: "pre-wrap",
};

const mutedStyle = {
  color: "var(--janus-text-muted)",
  fontSize: "0.95rem",
  margin: "0 0 20px",
};

const ipListStyle = {
  margin: "8px 0 0",
  padding: "0",
  listStyle: "none",
  fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
  fontSize: "0.8rem",
  display: "flex",
  flexWrap: "wrap",
  gap: "6px 12px",
};

class Ip2cApp extends Component {
  constructor() {
    super();
    this.state = {
      mode: "system",
      ipsText: "",
      loading: false,
      sampling: false,
      error: null,
      summary: null,
      specials: [],
      failures: [],
      selected: [],
      meta: null,
      countryOptions: [],
      sampleCount: 5,
      sampleCountry: ALL_COUNTRIES,
    };
  }

  componentDidMount() {
    countryMap.setOnSelect((groups) => this.setState({ selected: groups }));
    loadMeta()
      .then((meta) => this.setState({ meta }))
      .catch(() => {});
    loadCountryOptions()
      .then((countryOptions) => {
        const sampleCountry =
          countryOptions.some((opt) => opt.value === this.state.sampleCountry)
            ? this.state.sampleCountry
            : countryOptions[0]?.value || ALL_COUNTRIES;
        this.setState({ countryOptions, sampleCountry });
      })
      .catch(() => {});
    this.detectVisitorIp();
  }

  async addRandomIps() {
    const count = this.state.sampleCount;
    const country = this.state.sampleCountry;
    if (!country) {
      this.setState({ error: "Choose a country for random IPs" });
      return;
    }
    if (!count || count < 1) {
      this.setState({ error: "Enter how many random IPs to add" });
      return;
    }

    this.setState({ sampling: true, error: null });
    try {
      const ips = await randomIpsForCountry(country, count);
      if (ips.length === 0) {
        this.setState({
          sampling: false,
          error: `Could not sample IPs for ${country}`,
        });
        return;
      }
      const existing = this.state.ipsText.trim();
      const ipsText = existing ? `${existing}\n${ips.join("\n")}` : ips.join("\n");
      this.setState({ sampling: false, ipsText, error: null });
    } catch (err) {
      this.setState({
        sampling: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  async detectVisitorIp() {
    try {
      const response = await fetch("https://api.ipify.org?format=json");
      if (!response.ok) return;
      const data = await response.json();
      if (data && data.ip && !this.state.ipsText.trim()) {
        this.setState({ ipsText: data.ip });
      }
    } catch {
      // optional convenience; ignore failures
    }
  }

  setMode(mode) {
    this.setState({ mode });
  }

  async resolve() {
    const text = this.state.ipsText.trim();
    if (!text) {
      this.setState({
        error: "Enter one or more IPv4 or IPv6 addresses",
        summary: null,
        specials: [],
        failures: [],
        selected: [],
      });
      countryMap.show(null);
      return;
    }

    this.setState({
      loading: true,
      error: null,
      selected: [],
    });

    try {
      const { countries, specials, failures, total } =
        await resolveIpsBulk(text);

      if (countries.length === 0 && specials.length === 0) {
        this.setState({
          loading: false,
          summary: null,
          specials: [],
          failures,
          selected: [],
          error:
            failures.length > 0
              ? `No matches (${failures.length} failed)`
              : "No match for those addresses",
        });
        countryMap.show(null);
        return;
      }

      const hitCount = countries.reduce((n, c) => n + c.ips.length, 0);
      const specialCount = specials.reduce((n, c) => n + c.ips.length, 0);
      this.setState({
        loading: false,
        error: null,
        specials,
        failures,
        selected: [],
        summary: {
          total,
          countries: countries.length,
          hits: hitCount,
          specials: specialCount,
          failed: failures.length,
        },
      });
      countryMap.show(countries);
    } catch (err) {
      this.setState({
        loading: false,
        summary: null,
        specials: [],
        failures: [],
        selected: [],
        error: err instanceof Error ? err.message : String(err),
      });
      countryMap.show(null);
    }
  }

  renderGroupCard(group, index) {
    const flagImg = group.flag
      ? html`<img
          style=${flagStyle}
          alt=${`${group.description || group.code} flag`}
          src=${`data:image/svg+xml;base64,${group.flag}`}
        />`
      : html`<span style=${{ color: "var(--janus-text-muted)" }}>No flag</span>`;

    const coords =
      typeof group.lat === "number" && typeof group.lon === "number"
        ? `${group.lat}, ${group.lon}`
        : "—";

    const ips = Array.isArray(group.ips) ? group.ips : [];

    return html`
      <div
        key=${group.code || index}
        style=${{
          ...resultGridStyle,
          ...(index > 0
            ? {
                marginTop: "16px",
                paddingTop: "16px",
                borderTop: "1px solid var(--janus-border)",
              }
            : {}),
        }}
      >
        ${flagImg}
        <div>
          <div style=${{ fontSize: "1.15rem", fontWeight: "600" }}>
            ${group.description || group.code}
          </div>
          <div style=${{ color: "var(--janus-text-muted)", marginTop: "4px" }}>
            ${group.countryCode || group.code}
            · ${group.type}
            · ${ips.length} hit${ips.length === 1 ? "" : "s"}
          </div>
          <div style=${{ marginTop: "8px", fontSize: "0.9rem" }}>
            Position: ${coords}
          </div>
          ${ips.length
            ? html`<ul style=${ipListStyle}>
                ${ips.map((ip) => html`<li key=${ip}>${ip}</li>`)}
              </ul>`
            : ""}
        </div>
      </div>
    `;
  }

  renderSelected() {
    const { selected } = this.state;
    if (!selected || selected.length === 0) {
      return html`
        <p style=${{ ...mutedStyle, margin: "12px 0 0" }}>
          Click a marker for country details. Nearby countries on the current
          zoom share the same tooltip and details.
        </p>
      `;
    }

    const title =
      selected.length === 1
        ? selected[0].description || selected[0].code
        : `${selected.length} nearby countries`;

    return html`
      <div
        style=${{
          marginTop: "14px",
          padding: "14px 16px",
          borderRadius: "var(--janus-radius)",
          border: "1px solid var(--janus-border)",
          background: "var(--janus-raised)",
        }}
      >
        <div
          style=${{
            fontSize: "0.8rem",
            fontWeight: "600",
            letterSpacing: "0.02em",
            textTransform: "uppercase",
            color: "var(--janus-text-muted)",
            marginBottom: "10px",
          }}
        >
          ${title}
        </div>
        ${selected.map((group, index) => this.renderGroupCard(group, index))}
      </div>
    `;
  }

  renderSummary() {
    const { summary, specials, failures } = this.state;
    if (!summary) return "";

    return html`
      <p style=${{ ...mutedStyle, margin: "12px 0 0" }}>
        ${summary.hits} mapped hit${summary.hits === 1 ? "" : "s"} across
        ${summary.countries} countr${summary.countries === 1 ? "y" : "ies"}
        ${summary.specials
          ? ` · ${summary.specials} special range${summary.specials === 1 ? "" : "s"}`
          : ""}
        ${summary.failed
          ? ` · ${summary.failed} failed`
          : ""}
        · ${summary.total} unique address${summary.total === 1 ? "" : "es"}
      </p>
      ${specials.length
        ? html`<div style=${{ marginTop: "10px" }}>
            ${specials.map((group, index) => this.renderGroupCard(group, index))}
          </div>`
        : ""}
      ${failures.length
        ? html`<ul
            style=${{
              ...ipListStyle,
              color: "var(--janus-error)",
              marginTop: "10px",
            }}
          >
            ${failures.map(
              (f) =>
                html`<li key=${f.ip}>${f.ip}: ${f.error}</li>`,
            )}
          </ul>`
        : ""}
    `;
  }

  render() {
    const {
      mode,
      ipsText,
      loading,
      sampling,
      error,
      meta,
      countryOptions,
      sampleCount,
      sampleCountry,
    } = this.state;
    const ModeIcon =
      mode === "light" ? SunIcon : mode === "dark" ? MoonIcon : DayNightIcon;

    return html`
      <BaseTheme mode=${mode}></BaseTheme>
      <main style=${shellStyle}>
        <div
          style=${{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-start",
            gap: "12px",
          }}
        >
          <div style=${brandRowStyle}>
            <img
              src="./logo.svg"
              width="72"
              height="72"
              alt="ip2country"
            />
            <div>
              <h1 style=${{ margin: "0", fontSize: "1.75rem" }}>ip2country</h1>
              <p style=${{ ...mutedStyle, margin: "4px 0 0" }}>
                Resolve IPv4 and IPv6 to country from static chunked data
              </p>
            </div>
          </div>
          <Button
            color="accent"
            headIcon=${ModeIcon}
            onClick=${() =>
              this.setMode(
                mode === "system"
                  ? "light"
                  : mode === "light"
                    ? "dark"
                    : "system",
              )}
          >
            ${mode}
          </Button>
        </div>

        <Card
          title="Lookup"
          subtitle="One address per line, or separated by commas / spaces"
        >
          <div style=${formRowStyle}>
            <Field label="IP addresses">
              <textarea
                style=${textareaStyle}
                placeholder=${"8.8.8.8\n1.1.1.1\n2001:4860:4860::8888"}
                value=${ipsText}
                onInput=${(event) =>
                  this.setState({ ipsText: event.target.value })}
              ></textarea>
            </Field>
            <div style=${sampleRowStyle}>
              <Field label="Random count" style=${{ flex: "0 1 110px" }}>
                <NumberInput
                  color="accent"
                  min=${1}
                  max=${1000}
                  step=${1}
                  value=${sampleCount}
                  onChange=${(value) =>
                    this.setState({
                      sampleCount:
                        value === undefined ? 1 : Math.max(1, Math.min(1000, value)),
                    })}
                />
              </Field>
              <Field label="Country" style=${{ flex: "1 1 220px" }}>
                <Select
                  color="accent"
                  style=${{ width: "100%" }}
                  searchable=${true}
                  clearable=${false}
                  placeholder="Select country"
                  options=${countryOptions}
                  value=${sampleCountry}
                  onChange=${(value) =>
                    this.setState({ sampleCountry: value || "" })}
                />
              </Field>
              <Button
                color="accent"
                disabled=${sampling || !sampleCountry}
                onClick=${() => this.addRandomIps()}
              >
                ${sampling ? "Adding…" : "Add random"}
              </Button>
            </div>
            <div>
              <Button
                color="accent"
                headIcon=${MapPinIcon}
                disabled=${loading}
                onClick=${() => this.resolve()}
              >
                ${loading ? "Resolving…" : "Resolve"}
              </Button>
            </div>
          </div>
          ${error
            ? html`<p
                style=${{
                  color: "var(--janus-error)",
                  margin: "12px 0 0",
                }}
              >${error}</p>`
            : ""}
          ${this.renderSummary()}
        </Card>

        <Card
          title="Map"
          subtitle="Country centre points · numbers show hit counts · hover for details"
          style=${{ marginTop: "20px" }}
        >
          ${countryMap.host}
          ${this.renderSelected()}
        </Card>

        <Card
          title="Static data API"
          subtitle="Fetch these from any frontend"
          style=${{ marginTop: "20px" }}
        >
          <p style=${mutedStyle}>
            Chunks are generated from the same RIR data as the npm package.
            Special ranges (loopback, private, link-local, cgnat) are resolved
            in the client and are not present in the range files.
          </p>
          <code style=${codeBlockStyle}
>data/meta.json
data/details.json
data/country-ipv4.json   → {CC:[{s,e}, ...]}
data/flags/{CC}.json
data/ipv4/{0-255}.json   → [{s,e,c}, ...]
data/ipv6/{hhhh}.json    → [{su,eu,sl,el,c}, ...]</code>
          ${meta
            ? html`<p
                style=${{
                  ...mutedStyle,
                  marginTop: "12px",
                  marginBottom: "0",
                }}
              >
                Data version ${meta.version} · ${meta.ipv4Ranges} IPv4 ranges ·
                ${meta.ipv6Ranges} IPv6 ranges · generated ${meta.generatedAt}
              </p>`
            : ""}
        </Card>
      </main>
    `;
  }
}

Component.register(Ip2cApp);
