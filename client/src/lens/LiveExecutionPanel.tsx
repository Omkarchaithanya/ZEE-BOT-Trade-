import { useState } from "react";
import {
  AlertTriangle,
  LockKeyhole,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { trpc } from "@/lib/trpc";
import "./agent.css";

export default function LiveExecutionPanel({ enabled }: { enabled: boolean }) {
  const [notice, setNotice] = useState<string | null>(null);
  const status = trpc.lens.liveStatus.useQuery(undefined, {
    enabled,
    retry: false,
    refetchInterval: 10_000,
  });
  const reconcile = trpc.lens.liveReconcile.useMutation();
  const disarm = trpc.lens.liveDisarm.useMutation();
  const kill = trpc.lens.liveKillSwitch.useMutation();
  const arm = trpc.lens.liveArm.useMutation();
  const current = status.data;
  const busy =
    reconcile.isPending || disarm.isPending || kill.isPending || arm.isPending;
  const act = async (action: () => Promise<unknown>, message: string) => {
    try {
      await action();
      setNotice(message);
      await status.refetch();
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : "Live control request failed."
      );
    }
  };
  return (
    <section
      className="lens-card live-execution-panel"
      aria-labelledby="live-execution-heading"
    >
      <div className="agent-panel-heading">
        <ShieldAlert size={17} />
        <div>
          <h2 id="live-execution-heading">Live execution boundary</h2>
          <p>Separate broker subsystem · disabled by default</p>
        </div>
        <span
          className={`agent-count ${current?.armed ? "live-count-armed" : ""}`}
        >
          {current?.armed ? "ARMED" : "OFF"}
        </span>
      </div>
      <p className="live-execution-warning">
        <AlertTriangle size={14} /> This control surface is separate from the
        virtual account. The live order route remains fail-closed until broker
        configuration, reconciliation, risk acceptance, and explicit activation
        are complete.
      </p>
      <div className="live-execution-facts">
        <span>
          <b>Trading flag</b>
          {current?.enabled ? "Enabled" : "Disabled"}
        </span>
        <span>
          <b>Broker token</b>
          {current?.configured ? "Configured" : "Not configured"}
        </span>
        <span>
          <b>Kill switch</b>
          {current?.killSwitch ? "ON" : "OFF"}
        </span>
        <span>
          <b>Last reconcile</b>
          {current?.reconciledAt
            ? new Date(current.reconciledAt).toLocaleTimeString()
            : "Not run"}
        </span>
      </div>
      <div className="live-execution-actions">
        <button
          type="button"
          disabled={busy || !current?.configured}
          onClick={() =>
            void act(
              () => reconcile.mutateAsync(),
              "Broker account reconciled; review the returned account state."
            )
          }
        >
          <RefreshCw size={13} /> Reconcile account
        </button>
        <button
          type="button"
          disabled={busy || !current?.armed}
          onClick={() =>
            void act(() => disarm.mutateAsync(), "Live execution disarmed.")
          }
        >
          <LockKeyhole size={13} /> Disarm
        </button>
        <button
          type="button"
          disabled={busy || !current?.killSwitch}
          onClick={() =>
            void act(
              () => kill.mutateAsync({ enabled: false }),
              "Kill switch change requested."
            )
          }
        >
          <ShieldCheck size={13} /> Request enable
        </button>
        <button
          type="button"
          disabled={
            busy ||
            !current?.enabled ||
            !current?.configured ||
            current?.killSwitch ||
            current?.armed
          }
          onClick={() =>
            void act(
              () => arm.mutateAsync({ confirmation: "ENABLE_LIVE_TRADING" }),
              "Live execution armed only after explicit server confirmation."
            )
          }
        >
          <ShieldAlert size={13} /> Arm live
        </button>
      </div>
      {notice && (
        <p className="live-execution-notice" role="status">
          {notice}
        </p>
      )}
    </section>
  );
}
