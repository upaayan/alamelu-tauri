// A page's own code without a window: just enough of React to call a component, run its effects and use its handlers.
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
let page;
const slot = (first) => page.slots[page.next++] ??= first();
const changed = (kept, deps) => !deps || !kept.deps || deps.some((dep, index) => !Object.is(dep, kept.deps[index]));
const react = {
  useRef: (current) => slot(() => ({ current })),
  useState: (first) => {
    const own = page;
    const kept = slot(() => ({ value: first }));
    return [kept.value, (next) => {
      kept.value = typeof next === "function" ? next(kept.value) : next;
      if (!own.drawing) own.draw();
    }];
  },
  useMemo: (make, deps) => {
    const kept = slot(() => ({}));
    if (changed(kept, deps)) Object.assign(kept, { value: make(), deps });
    return kept.value;
  },
  useCallback: (callback, deps) => react.useMemo(() => callback, deps),
  useEffect: (effect, deps) => {
    const kept = slot(() => ({}));
    if (changed(kept, deps)) page.effects.push(() => { kept.end?.(); Object.assign(kept, { end: effect(), deps }); });
  },
};
const jsx = (type, props) => ({ type, props });

/** Loads what a file of src/ exports; `modules` stand in for packages. */
export async function load(file, modules = {}) {
  const { outputFiles } = await build({
    entryPoints: [path.join(desktop, "src", file)],
    bundle: true, platform: "node", format: "cjs", write: false, logLevel: "error", jsx: "automatic",
    external: ["react", "react/jsx-runtime", "@xterm/*"], loader: { ".css": "empty" }, define: { "import.meta.url": JSON.stringify(import.meta.url) },
  });
  const loaded = { exports: {} };
  const require = createRequire(path.join(desktop, "package.json"));
  const standIns = { react, "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "" }, ...modules };
  new Function("require", "module", "exports", outputFiles[0].text)((name) => standIns[name] ?? (name.endsWith(".css") ? {} : require(name)), loaded, loaded.exports);
  return loaded.exports;
}

/** Shows a component; `element` stands for every element it holds on to. find() looks through what is drawn now. */
export function show(component, props, element = {}) {
  const shown = {
    slots: [], effects: [],
    draw(next = props) {
      props = next;
      page = Object.assign(shown, { next: 0, drawing: true });
      shown.tree = component(props);
      for (const { props: { ref } } of shown.find(() => true)) if (ref) ref.current = element;
      for (const effect of shown.effects.splice(0)) effect();
      shown.drawing = false;
    },
    find(matches, from = shown.tree) {
      const found = [];
      const look = (node) => {
        if (Array.isArray(node)) node.forEach(look);
        else if (node?.props) {
          if (matches(node)) found.push(node);
          look(node.props.children);
        }
      };
      look(from);
      return found;
    },
    text: (className) => shown.find((node) => node.props.className === className).map((node) => node.props.children).join(),
  };
  shown.draw();
  return shown;
}
