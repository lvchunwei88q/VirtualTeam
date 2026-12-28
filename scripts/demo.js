'use strict';

/**
 * 演示用虚拟团队：1 个经理 + 3 个员工 + 1 个“队长”客户端。
 * 目的：在没有真实 LLM 的情况下，把「方向 → 派活 → ack → 回报 → 验收 → 记录」全流程跑出来。
 *
 * 用法：先 npm start 起服务，另开一个终端 npm run demo
 * 环境变量：VT_URL 默认 ws://localhost:8787/ws
 */

const WebSocket = require('ws');

const URL = process.env.VT_URL || 'ws://localhost:8787/ws';
const SPEED = Number(process.env.VT_SPEED || 1); // 1 = 正常速度，2 = 两倍速
const log = (...args) => console.log('[demo]', ...args);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms / SPEED));

class Client {
  constructor({ role, name, duty, caps }) {
    this.role = role;
    this.name = name;
    this.duty = duty;
    this.caps = caps || [];
    this.listeners = new Set();
    this.token = null;
    this.ws = null;
  }

  on(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  send(payload) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
      return true;
    }
    return false;
  }

  connect() {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(URL);
      this.ws = ws;
      const timer = setTimeout(() => reject(new Error(`${this.name} 连接超时`)), 6000);

      ws.on('open', () => {
        ws.send(
          JSON.stringify({
            type: 'hello',
            role: this.role,
            name: this.name,
            duty: this.duty,
            caps: this.caps,
            token: this.token,
          })
        );
      });

      ws.on('message', (raw) => {
        let msg;
        try {
          msg = JSON.parse(raw.toString());
        } catch {
          return;
        }
        if (msg.type === 'welcome') {
          clearTimeout(timer);
          if (msg.you?.token) this.token = msg.you.token;
          this.state = msg.state;
          log(`${this.name} 已接入（${this.role}）`);
          resolve(msg);
          return;
        }
        if (msg.type === 'error') {
          clearTimeout(timer);
          log(`${this.name} 被拒绝：${msg.code} ${msg.message}`);
          reject(new Error(msg.message));
          return;
        }
        if (msg.type === 'state') this.state = msg.state;
        for (const fn of this.listeners) fn(msg);
      });

      ws.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      ws.on('close', () => {
        for (const fn of this.listeners) fn({ type: 'socket.close' });
      });
    });
  }

  once(type, timeout = 5000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        off();
        reject(new Error(`${this.name} 等待 ${type} 超时`));
      }, timeout);
      const off = this.on((msg) => {
        if (msg.type !== type) return;
        clearTimeout(timer);
        off();
        resolve(msg);
      });
    });
  }

  close() {
    if (this.ws) this.ws.close();
  }
}

async function waitForServer() {
  for (let i = 0; i < 20; i += 1) {
    const ok = await new Promise((resolve) => {
      const ws = new WebSocket(URL);
      const done = (v) => {
        try {
          ws.close();
        } catch {
          /* ignore */
        }
        resolve(v);
      };
      ws.on('open', () => done(true));
      ws.on('error', () => done(false));
      setTimeout(() => done(false), 700);
    });
    if (ok) return;
    await sleep(400);
  }
  throw new Error(`连不上 ${URL}，请先运行 npm start`);
}

async function main() {
  await waitForServer();
  log('服务可达，开始拉起虚拟团队');

  const human = new Client({ role: 'human', name: '队长' });
  await human.connect();

  const manager = new Client({
    role: 'manager',
    name: '经理 NOVA',
    duty: '统筹规划 · 拆任务 · 验收',
    caps: ['规划', '拆解', '验收'],
  });
  await manager.connect();
  await sleep(400);

  const coder = new Client({
    role: 'worker',
    name: '研发 VEGA',
    duty: '写代码 · 实现与自测',
    caps: ['TypeScript', 'Node', 'WebSocket'],
  });
  const tester = new Client({
    role: 'worker',
    name: '测试 ORION',
    duty: '测试 · 回归与用例',
    caps: ['回归', '边界', '自动化'],
  });
  const reviewer = new Client({
    role: 'worker',
    name: '评审 LYRA',
    duty: '找 bug · 提意见',
    caps: ['代码评审', '可读性', '风险'],
  });

  for (const c of [coder, tester, reviewer]) {
    await c.connect();
    await sleep(300);
  }

  await sleep(1200);

  /* ---------------- 1. 队长下达方向 ---------------- */
  human.send({
    type: 'directive',
    text: '两周内交付「虚拟团队指挥台」v1：WebSocket 协议、四模块界面、共享记录与存档，先保证流程闭环再谈好看。',
  });
  humAck();
  await sleep(1200);

  function humAck() {
    human.send({ type: 'chat', text: '先跑通闭环，界面细节后置。谁有阻塞直接说。' });
  }

  manager.send({
    type: 'chat',
    text: '收到方向。拆成三条：协议与状态机、前端四模块、存档与记录；先定优先级再派活。',
  });
  await sleep(1600);

  /* ---------------- 2. 经理提问人类 ---------------- */
  manager.send({
    type: 'question',
    text: '先做哪条线？我的建议是先协议后界面，这样员工并行时有稳定契约。',
    options: ['先协议，再界面', '先界面，协议后补', '两条并行，我盯进度'],
  });
  await sleep(2200);

  human.send({ type: 'answer', text: '先协议，再界面' });
  await sleep(900);

  manager.send({ type: 'chat', text: '按「先协议」推进。研发先出握手与消息表，测试同步写用例，评审盯边界。' });
  await sleep(800);

  /* ---------------- 3. 派活 ---------------- */
  const t1p = manager.once('task.created');
  manager.send({
    type: 'task.create',
    title: '实现 WS 协议与内存状态机',
    desc: 'hello/welcome 握手、权限校验、任务状态流转、广播 state；产出 PROTOCOL.md。',
    assigneeId: coder.state.agents.find((a) => a.name === coder.name)?.id,
    priority: 'high',
  });
  const t1 = (await t1p).id;

  await sleep(500);
  const t2p = manager.once('task.created');
  manager.send({
    type: 'task.create',
    title: '编写协议回归用例',
    desc: '覆盖握手、越权消息拒绝、状态流转非法跳转、断线重连恢复。',
    assigneeId: tester.state.agents.find((a) => a.name === tester.name)?.id,
    priority: 'normal',
  });
  const t2 = (await t2p).id;

  await sleep(500);
  const t3p = manager.once('task.created');
  manager.send({
    type: 'task.create',
    title: '评审协议边界与错误处理',
    desc: '重点看重复 ack、跨员工改任务、超时与重连时的状态一致性。',
    assigneeId: reviewer.state.agents.find((a) => a.name === reviewer.name)?.id,
    priority: 'normal',
  });
  const t3 = (await t3p).id;

  await sleep(900);

  /* ---------------- 4. 员工确认 ---------------- */
  coder.send({ type: 'task.ack', taskId: t1 });
  await sleep(300);
  tester.send({ type: 'task.ack', taskId: t2 });
  await sleep(300);
  reviewer.send({ type: 'task.ack', taskId: t3 });
  await sleep(1200);

  /* ---------------- 5. 进展与阻塞 ---------------- */
  coder.send({ type: 'chat', text: '握手和广播先跑通了，正在把权限校验补进 dispatch。' });
  coder.send({ type: 'task.report', taskId: t1, status: 'in_progress', note: '骨架完成 60%，state 广播已可用' });
  await sleep(1600);

  tester.send({ type: 'task.report', taskId: t2, status: 'blocked', note: '协议文档还没落地，用例只能按猜测写' });
  tester.send({ type: 'chat', text: '卡在协议文档：消息表和错误码没定，用例只能覆盖握手。' });
  await sleep(1400);

  manager.send({ type: 'chat', text: '研发先把 PROTOCOL.md 与错误码表放出来，测试按表补用例；评审同步看文档。' });
  manager.send({ type: 'note.add', title: '阻塞点：用例需要确定的消息表', body: 'PROTOCOL.md 未落地前，测试用例只能覆盖握手与错误返回；状态流转用例等文档。', tags: ['测试', '阻塞'] });
  await sleep(1400);

  coder.send({ type: 'chat', text: '文档已写入仓库 PROTOCOL.md，错误码沿用 code 字段。' });
  manager.send({ type: 'note.add', title: '协议约定：所有下行状态变更用 state 全量快照', body: '服务端每次变更广播 {type:"state", state}，客户端按 id 增量渲染，不做局部 patch，保证重连后一致。', tags: ['协议', '约定'] });
  await sleep(1400);

  tester.send({ type: 'task.report', taskId: t2, status: 'in_progress', note: '解除阻塞，按消息表补用例' });
  await sleep(1200);

  /* ---------------- 6. 交付与评审 ---------------- */
  coder.send({ type: 'task.report', taskId: t1, status: 'review', note: '协议、状态机、广播完成；自测 12 条用例通过' });
  await sleep(1400);

  reviewer.send({ type: 'chat', text: '两个意见：① 员工断线后任务应保留 assignee 而不是回收；② 重复 ack 应返回 bad_transition 而不是静默成功。' });
  manager.send({ type: 'note.add', title: '评审意见：断线与重复 ack', body: '断线保留 assignee，重连可直接续做；重复 ack 返回 bad_transition，避免任务被反复推进。', tags: ['评审', '协议'] });
  reviewer.send({ type: 'task.report', taskId: t3, status: 'review', note: '审完，2 条意见已由经理记录' });
  await sleep(1600);

  tester.send({ type: 'task.report', taskId: t2, status: 'review', note: '18 条用例全绿，含越权与非法跳转' });
  await sleep(1600);

  /* ---------------- 7. 验收 ---------------- */
  manager.send({ type: 'task.review', taskId: t1, decision: 'approve', note: '按评审意见补断线保留即可' });
  await sleep(700);
  manager.send({ type: 'task.review', taskId: t2, decision: 'approve' });
  await sleep(700);
  manager.send({ type: 'task.review', taskId: t3, decision: 'approve' });
  await sleep(1200);

  manager.send({
    type: 'note.add',
    title: '本轮结论',
    body: '协议先行跑通，三条任务全部验收；遗留：断线保留 assignee、重复 ack 返回 bad_transition，下一轮修。',
    tags: ['结论', 'v1'],
  });
  await sleep(800);

  manager.send({ type: 'chat', text: 'v1 闭环完成。下一轮我会按存档里的遗留项开任务。' });
  human.send({ type: 'chat', text: '收到。团队保持在线，等我下一批方向。' });
  await sleep(600);
  manager.send({ type: 'chat', text: '全员保持连接待命。' });

  log('演示流程结束，成员保持在线（Ctrl+C 结束）');

  setInterval(() => {
    for (const c of [human, manager, coder, tester, reviewer]) c.send({ type: 'heartbeat' });
  }, 15000);

  for (const c of [human, manager, coder, tester, reviewer]) {
    c.on((msg) => {
      if (msg.type === 'error') log(`${c.name} 收到错误 ${msg.code}: ${msg.message}`);
    });
  }
}

main().catch((err) => {
  console.error('[demo] 失败：', err.message);
  process.exitCode = 1;
});
