import { createHash } from "node:crypto";
import { isIP } from "node:net";
import type { BrokerConfig } from "./liveBroker";

function hash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

const flag = (key: string) => process.env[key]?.trim() === "true";
const setting = (key: string) => process.env[key]?.trim() ?? "";

export function liveConfig() {
  const accessToken = setting("BROKER_ACCESS_TOKEN");
  const analytics = setting("UPSTOX_ANALYTICS_TOKEN");
  const accountId = setting("BROKER_ACCOUNT_ID");
  const ip = setting("BROKER_REGISTERED_EGRESS_IP");
  const algoName = setting("BROKER_ALGO_NAME");
  const acceptance = setting("BROKER_LIVE_ACCEPTANCE_REFERENCE");
  const validIp = ip && isIP(ip) !== 0;
  const validAlgoName = !algoName || /^[A-Za-z0-9 _-]{1,100}$/.test(algoName);
  const enabled = flag("LIVE_TRADING_ENABLED");
  const dataApproved = flag("LIVE_DATA_USE_APPROVED");
  const persistent = flag("LIVE_AGENT_PERSISTENT_HOST");
  const filingsEnabled =
    flag("LIVE_FILING_GUARD_ALLOWED") &&
    flag("LENS_DISCLOSURES_ALLOWED") &&
    Boolean(setting("STOCKINSIGHTS_API_KEY"));
  const broker: BrokerConfig | null =
    accessToken &&
    accessToken !== analytics &&
    /^[\x21-\x7e]{1,4096}$/.test(accessToken) &&
    /^[A-Za-z0-9-]{3,32}$/.test(accountId) &&
    (!ip || validIp) &&
    validAlgoName
      ? {
          accessToken,
          accountId,
          registeredIp: ip || null,
          algoName: algoName || null,
        }
      : null;
  const brokerAccepted = Boolean(
    broker && validIp && acceptance.length >= 6 && acceptance.length <= 160
  );
  const writeBlock = !enabled
    ? "Live order routing is disabled on this server."
    : !broker
      ? "The separate Upstox trading token and expected account ID are required."
      : !brokerAccepted
        ? "Broker acceptance for this account and a registered static egress address are required."
        : !persistent
          ? "A persistent private worker deployment is required."
          : null;
  const startBlock =
    writeBlock ??
    (!analytics
      ? "The independent Upstox Analytics Token is required."
      : !dataApproved
        ? "Confirm that your data entitlement permits this live-order use."
        : null);

  return {
    enabled,
    broker,
    brokerAccepted,
    analyticsConfigured: Boolean(analytics),
    filingsEnabled,
    writeBlock,
    startBlock,
    // Never return either fingerprint from a procedure or include it in audit payloads.
    accountFingerprint: broker
      ? hash(`upstox:${broker.accountId.toUpperCase()}`)
      : null,
    configKey: hash(
      JSON.stringify([
        accessToken,
        analytics,
        accountId,
        ip,
        algoName,
        acceptance,
        enabled,
        dataApproved,
        persistent,
        filingsEnabled,
      ])
    ),
  };
}

export type LiveConfig = ReturnType<typeof liveConfig>;
