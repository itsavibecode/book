// Runs one node's effect stack on WebGL2; the twin of stack-cpu.ts, step for step. Every buffer
// is a document-sized RGBA8 target from the runner's pool. Cached stage outputs and style results
// are owned by the EffectCache and go back to the pool when evicted or replaced.
import type { Effect } from '../types';
import { blendIndex, GLSL_BLEND } from '../compositor/blend';
import { runFusedGl } from './adjust-fused';
import type { GlAux } from './aux-inputs';
import type { EffectCache, NodeEntry } from './cache';
import { layerDistance } from './distance';
import type { GlRunner, Target } from './gl-runner';
import { passesSig, runPassesGl, runPassesGlKeep, type GlInput, type GlInputs } from './passes';
import { docAlphaBounds, glAlphaBounds } from './bounds';
import { planIsEmpty, planStack, type StackPlan } from './stack';
import type { FxOptions } from './stack-cpu';
import type { Pass } from './types';

export interface GlStyleLayer { target: Target; mode: number; amount: number }

export interface GlFx {
  content: Target;
  premul: boolean;
  under: GlStyleLayer[];
  body: Target | null;
  /** Targets the caller must release after drawing (results that were not cached). */
  transient: Target[];
}

const noCpu = (): void => { throw new Error('GL-only pass'); };

const PREMUL: Pass = { name: 'p', inputs: ['src'], glsl: 'vec4 run(ivec2 p) { return premul(src(p)); }', cpu: noCpu };

function img(t: Target): GlInput {
  return { kind: 'img', tex: t.tex, w: t.w, h: t.h, scale: 1 };
}

let nonce = 0;

export class GlEffects {
  constructor(private r: GlRunner, private aux: GlAux, readonly cache: EffectCache<Target>) {}

  private toPremul(t: Target, premul: boolean, temps: Target[]): Target {
    if (premul) return t;
    const out = runPassesGl(this.r, [PREMUL], { src: img(t) }, t.w, t.h).target;
    temps.push(out);
    return out;
  }

  /**
   * content() returns a document-sized straight target that this call takes ownership of.
   * null when the stack does nothing.
   */
  run(effects: readonly Effect[], content: () => Target, o: FxOptions): GlFx | null {
    const plan = planStack(effects, o.env, o.envKey, o.contentKey ?? `nocache${nonce++}`);
    if (planIsEmpty(plan)) return null;
    const cache = o.contentKey !== null ? this.cache : null;
    const entry = cache ? cache.use(o.nodeId) : null;
    const temps: Target[] = [];
    const transient: Target[] = [];
    const W = o.env.docW, H = o.env.docH;
    try {
      let cur: Target | null = null;
      let premul = false;
      let missed = false;
      let inputKey = o.contentKey ?? '';
      for (let i = 0; i < plan.stages.length; i++) {
        const st = plan.stages[i];
        const hit = !missed && entry ? entry.stages[i] : undefined;
        if (hit && hit.key === st.key) { cur = hit.buf; premul = hit.premul; inputKey = st.key; continue; }
        if (!missed) {
          missed = true;
          if (entry && cache) cache.truncate(entry, i);
        }
        if (!cur) { cur = content(); premul = false; temps.push(cur); }
        const nextIsFilter = plan.stages[i + 1]?.kind === 'filter';
        let out: Target = cur;
        if (st.kind === 'fused') {
          const inputs: GlInputs[] = [];
          for (const it of st.items) {
            const aux = this.aux.all(it.impl.aux?.(it.state, o.env), o.env) ?? {};
            const pre = it.impl.pre?.(it.state, o.env);
            if (pre && pre.length) {
              const pk = entry && cache ? `${inputKey}|${it.effect.id}|${it.impl.preKey ? it.impl.preKey(it.state) : passesSig(pre)}` : null;
              let last = pk && entry && cache ? cache.getAux(entry, pk) as GlInput | undefined : undefined;
              if (!last) {
                const srcP = this.toPremul(cur, premul, temps);
                const made = runPassesGl(this.r, pre, { src: img(srcP), ...aux }, W, H);
                if (pk && entry && cache) {
                  const t = made.target, r = this.r;
                  cache.setAux(entry, pk, { value: made, bytes: t.w * t.h * 4, release: () => r.release(t) });
                } else {
                  temps.push(made.target);
                }
                last = made;
              }
              inputs.push({ ...aux, [pre[pre.length - 1].name]: last });
            } else {
              inputs.push(aux);
            }
          }
          out = runFusedGl(this.r, cur, premul, st.items, inputs, nextIsFilter).target;
          premul = nextIsFilter;
        } else {
          const it = st.item;
          const aux = this.aux.all(it.impl.aux?.(it.state, o.env), o.env);
          if (aux) {
            const src = this.toPremul(cur, premul, temps);
            out = runPassesGl(this.r, it.impl.passes(it.state, o.env), { src: img(src), ...aux }, W, H).target;
            premul = true;
          }
        }
        if (out !== cur) {
          if (entry) entry.stages[i] = { key: st.key, buf: out, premul, bytes: out.w * out.h * 4 };
          else temps.push(out);
        } else if (entry) {
          // A skipped stage (missing asset) still records its key so later stages can be reused.
          entry.stages[i] = { key: st.key, buf: this.copy(out, temps), premul, bytes: out.w * out.h * 4 };
        }
        cur = entry ? entry.stages[i].buf : out;
        inputKey = st.key;
      }
      if (!cur) { cur = content(); premul = false; temps.push(cur); }
      if (plan.styles.length === 0) {
        if (temps.includes(cur)) { temps.splice(temps.indexOf(cur), 1); transient.push(cur); }
        return { content: cur, premul, under: [], body: null, transient };
      }
      return this.styles(plan, cur, premul, o, entry, temps, transient);
    } finally {
      for (const t of temps) this.r.release(t);
      cache?.unpin(o.nodeId);
    }
  }

  private copy(t: Target, _temps: Target[]): Target {
    return runPassesGl(this.r, [{ name: 'c', inputs: ['src'], glsl: 'vec4 run(ivec2 p) { return src(p); }', cpu: noCpu }], { src: img(t) }, t.w, t.h).target;
  }

  private styles(plan: StackPlan, cur: Target, premul: boolean, o: FxOptions, entry: NodeEntry<Target> | null,
    temps: Target[], transient: Target[]): GlFx {
    const key = `${plan.styleKey}|fill${o.fill}`;
    const keepCur = () => {
      if (temps.includes(cur)) { temps.splice(temps.indexOf(cur), 1); transient.push(cur); }
    };
    if (entry?.styled && entry.styled.key === key) {
      keepCur();
      const v = entry.styled.value as { under: GlStyleLayer[]; body: Target };
      return { content: cur, premul, under: v.under, body: v.body, transient };
    }
    const env = o.env, W = env.docW, H = env.docH, r = this.r;
    // Textures made for an uncached run (an adjustment layer's styles): deleted once drawn.
    const uncachedTextures: WebGLTexture[] = [];
    const srcP = this.toPremul(cur, premul, temps);
    const inputs: GlInputs = { src: img(srcP) };
    let maxReach = 0;
    for (const s of plan.styles) maxReach = Math.max(maxReach, s.impl.reach(s.state));
    const wantBounds = plan.styles.some((s) => s.impl.usesBounds?.(s.state));
    let bounds = wantBounds && entry?.bounds && entry.bounds.key === plan.contentKey ? entry.bounds.value : null;
    if (plan.styles.some((s) => s.impl.usesDistance?.(s.state))) {
      let dist = entry?.dist && entry.dist.key === plan.contentKey ? (entry.dist.value as GlInput) : null;
      if (!dist) {
        // One readback per alpha change; the field is exact and identical to the CPU one.
        const data = r.read(srcP);
        if (wantBounds && !bounds) bounds = docAlphaBounds({ data, x: 0, y: 0, w: W, h: H }, W, H);
        const f = layerDistance({ data, x: 0, y: 0, w: W, h: H }, W, H, maxReach + 2);
        const tex = r.uploadFloat(Math.max(1, f.w), Math.max(1, f.h), 2, f.w > 0 ? f.data : new Float32Array(2));
        dist = { kind: 'field', tex, w: f.w, h: f.h, channels: 2, scale: 1, x: f.x, y: f.y, fill: f.fill };
        const value = dist;
        if (entry && this.cache) this.cache.setDist(entry, { key: plan.contentKey, value, bytes: f.data.byteLength, release: () => r.deleteTexture(tex) });
        else uncachedTextures.push(tex);
      }
      inputs.dist = dist;
    }
    let penv = env;
    if (wantBounds) {
      // Alpha bounds once per alpha change: from the field's readback, else two texels read back.
      if (!bounds) bounds = glAlphaBounds(r, srcP, W, H);
      if (entry) entry.bounds = { key: plan.contentKey, value: bounds };
      penv = { ...env, layerBounds: bounds };
    }
    const under: GlStyleLayer[] = [];
    let body = this.bodyOf(cur, premul, o.fill);
    for (const s of plan.styles) {
      const aux = this.aux.all(s.impl.aux?.(s.state, env), env);
      if (!aux) continue;
      const passes = s.impl.passes(s.state, penv);
      const pics = s.impl.pictures?.(s.state);
      let pictures: Array<{ target: Target; mode: number }>;
      if (pics && pics.length) {
        const kept = runPassesGlKeep(r, passes, { ...inputs, ...aux }, W, H, pics.map((pc) => pc.pass));
        pictures = pics.map((pc) => {
          const k = kept[pc.pass];
          if (!k) throw new Error(`Style '${s.effect.type}' names a picture pass that does not exist`);
          return { target: k.target, mode: blendIndex(pc.blend) };
        });
        const used = new Set(pictures.map((pc) => pc.target));
        for (const k of Object.values(kept)) if (!used.has(k.target)) r.release(k.target);
      } else {
        pictures = [{ target: runPassesGl(r, passes, { ...inputs, ...aux }, W, H).target, mode: blendIndex(s.impl.blend(s.state)) }];
      }
      for (const pc of pictures) {
        if (s.impl.placement === 'under') under.push({ target: pc.target, mode: pc.mode, amount: s.effect.amount });
        else {
          const next = this.blendOnto(body, pc.target, pc.mode, s.effect.amount);
          r.release(body);
          r.release(pc.target);
          body = next;
        }
      }
    }
    if (entry && this.cache) {
      const bytes = (under.length + 1) * W * H * 4;
      this.cache.setStyled(entry, {
        key, value: { under, body }, bytes,
        release: () => { r.release(body); for (const u of under) r.release(u.target); },
      });
    } else {
      transient.push(body, ...under.map((u) => u.target));
    }
    keepCur();
    // GL keeps a deleted texture alive until the draws already issued with it have finished.
    for (const t of uncachedTextures) r.deleteTexture(t);
    return { content: cur, premul, under, body, transient };
  }

  private bodyOf(cur: Target, premul: boolean, fill: number): Target {
    return runPassesGl(this.r, [{
      name: 'b', inputs: ['src'], cpu: noCpu,
      glsl: `uniform int u_premul; uniform float u_fill;
vec4 run(ivec2 p) { vec4 s = src(p); if (s.a <= 0.0) return vec4(0.0); if (u_premul == 1) s = unpremul(s); return vec4(s.rgb, s.a * u_fill); }`,
      uniforms(u) { u.i('u_premul', premul ? 1 : 0); u.f('u_fill', fill); },
    }], { src: img(cur) }, cur.w, cur.h).target;
  }

  private blendOnto(body: Target, style: Target, mode: number, amount: number): Target {
    return runPassesGl(this.r, [{
      name: 'o', inputs: ['body', 'st'], cpu: noCpu,
      glsl: `${GLSL_BLEND}
uniform int u_mode; uniform float u_amt;
vec4 run(ivec2 p) { vec4 b = body(p); vec4 s = st(p); if (s.a <= 0.0) return b; return blendPixel(b, s.rgb, s.a * u_amt, u_mode, p); }`,
      uniforms(u) { u.i('u_mode', mode); u.f('u_amt', amount); },
    }], { body: img(body), st: img(style) }, body.w, body.h).target;
  }
}
