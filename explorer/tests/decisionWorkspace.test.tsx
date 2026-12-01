import assert from "node:assert/strict";
import test from "node:test";

import { JSDOM } from "jsdom";
import React from "react";

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "http://localhost",
});

Object.assign(globalThis, {
  React,
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  Node: dom.window.Node,
  IS_REACT_ACT_ENVIRONMENT: true,
});
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: dom.window.navigator,
});

const { act, cleanup, fireEvent, render, screen } = await import("@testing-library/react");
const { DecisionWorkspace } = await import("../src/workspaces/DecisionWorkspace/DecisionWorkspace.tsx");
const originalFetch = globalThis.fetch;

test.afterEach(() => {
  cleanup();
  globalThis.fetch = originalFetch;
});

test("shows a Chinese refund approval example without requesting or writing graph data", async () => {
  const requestedUrls: string[] = [];
  globalThis.fetch = async (input) => {
    requestedUrls.push(String(input));
    return new Response("[]", { status: 200, headers: { "content-type": "application/json" } });
  };

  render(<DecisionWorkspace />);

  await screen.findByText("当前图谱中暂无决策记录");
  fireEvent.click(screen.getByRole("button", { name: "查看退款审批示例" }));

  assert.ok(screen.getByText("演示数据，仅用于查看，不会写入图谱"));
  assert.ok(screen.getByText("系统核验退款申请，未发现异常。"));
  assert.ok(screen.getByText("客服根据退款政策复核订单与付款记录。"));
  assert.ok(screen.getByText("复核通过，退款申请获批。"));
  assert.ok(screen.getAllByText("已批准").length > 0);
  assert.deepEqual(requestedUrls, ["/api/decisions"]);

  fireEvent.click(screen.getByRole("button", { name: /示例-退款-风险核验/ }));
  assert.ok(screen.getByText("系统核验退款申请，未发现异常。"));
  assert.ok(screen.queryByText("客服根据退款政策复核订单与付款记录。") === null);

  fireEvent.click(screen.getByRole("button", { name: "返回实际决策" }));
  await screen.findByText("当前图谱中暂无决策记录");
  assert.deepEqual(requestedUrls, ["/api/decisions"]);
});

test("keeps the example selected if the live decision request finishes afterward", async () => {
  let resolveList!: (response: Response) => void;
  const listResponse = new Promise<Response>((resolve) => {
    resolveList = resolve;
  });
  const requestedUrls: string[] = [];

  globalThis.fetch = async (input) => {
    requestedUrls.push(String(input));
    if (String(input) === "/api/decisions") return listResponse;
    return new Response(JSON.stringify({ chain: [] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  render(<DecisionWorkspace />);
  fireEvent.click(screen.getByRole("button", { name: "查看退款审批示例" }));

  await act(async () => {
    resolveList(new Response(JSON.stringify([
      { decision_id: "live-refund-1", category: "refund_approval", outcome: "approved" },
    ]), { status: 200, headers: { "content-type": "application/json" } }));
    await listResponse;
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  assert.ok(screen.getByRole("heading", { name: "示例-退款-审批通过" }));
  assert.ok(screen.getByText("演示数据，仅用于查看，不会写入图谱"));
  assert.deepEqual(requestedUrls, ["/api/decisions"]);
});

test("translates real decision categories, outcomes, node types, and relationship labels", async () => {
  globalThis.fetch = async (input) => {
    if (String(input) === "/api/decisions") {
      return new Response(JSON.stringify([
        { decision_id: "refund-approval-1", category: "refund_approval", outcome: "approved" },
      ]), { status: 200, headers: { "content-type": "application/json" } });
    }

    return new Response(JSON.stringify({
      chain: [
        { id: "risk-check-1", type: "Decision", content: "已核验退款资格" },
        { id: "refund-approval-1", type: "Decision", relationship: "PRECEDENT_FOR", content: "退款申请已批准" },
      ],
    }), { status: 200, headers: { "content-type": "application/json" } });
  };

  render(<DecisionWorkspace />);

  assert.ok(await screen.findByText("已核验退款资格"));
  assert.ok(screen.getAllByText("退款审批").length > 0);
  assert.ok(screen.getAllByText("已批准").length > 0);
  assert.ok(screen.getAllByText("决策").length > 0);
  assert.ok(screen.getByText("为后续决策提供依据"));
  assert.equal(screen.queryByText("Causal Chain"), null);
});

test("shows a Chinese error when the decisions endpoint is unavailable", async () => {
  globalThis.fetch = async () => new Response("Service unavailable", { status: 503 });

  render(<DecisionWorkspace />);

  assert.ok(await screen.findByText("加载决策失败（HTTP 503）。"));
});
