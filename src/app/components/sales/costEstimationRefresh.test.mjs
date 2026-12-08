import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, Module } from "node:module";
import { transformSync } from "esbuild";
import React from "react";
import * as pricing from "../../../../shared/quotationPricing.mjs";
import * as materialQuantity from './materialQuantity.mjs';

const require = createRequire(import.meta.url);

function harness(initialBoms = {}, serverCosting = true) {
  const slots = [];
  let cursor = 0;
  let effects = [];
  let dirty = false;
  let tree;
  let applied = [];
  let changes = [];

  const categories = [
    "filter_media", "endcap", "inner_core",
    "outer_core", "bonding_adhesive", "oring", "gasket"
  ];

  let materials = categories.map((category, i) => ({
    id: String(i + 1),
    name: "Material " + (i + 1),
    category,
    source: "database",
    referenceUnitPrice: 10,
    unitPrice: 10,
    qtyInStock: 100,
    quantityStatus: "verified",
    unit: "pc"
  }));

  const config = {
    laborCost: 380,
    markupPct: 30,
    vatType: "Exclusive",
    vatRate: 12,
    includeLabor: true,
    applyMarkup: true,
    applyVAT: true
  };

  const inquiry = {
    products: [
      { id: "11", type: "Air Filter", qty: 10 },
      { id: "12", type: "Air Filter", qty: 20 }
    ],
    costConfig: config
  };

  const findBOMTemplate = () => undefined;

  const hooks = {
    ...React,

    useState(initial) {
      const index = cursor++;
      if (!Object.hasOwn(slots, index)) {
        slots[index] = typeof initial === "function"
          ? initial() : initial;
      }
      return [slots[index], next => {
        const value = typeof next === "function"
          ? next(slots[index]) : next;
        if (!Object.is(value, slots[index])) {
          slots[index] = value;
          dirty = true;
        }
      }];
    },

    useRef(initial) {
      const index = cursor++;
      if (!Object.hasOwn(slots, index)) {
        slots[index] = { current: initial };
      }
      return slots[index];
    },

    useMemo(fn, deps) {
      const index = cursor++;
      const previous = slots[index];

      if (
        previous &&
        deps &&
        previous.deps &&
        deps.length === previous.deps.length &&
        deps.every((value, i) =>
          Object.is(value, previous.deps[i])
        )
      ) {
        return previous.value;
      }

      const value = fn();
      slots[index] = { deps, value };
      return value;
    },

    useEffect(fn, deps) {
      const index = cursor++;
      const previous = slots[index];

      if (!previous || deps.some(
        (value, i) => !Object.is(value, previous[i])
      )) {
        slots[index] = deps;
        effects.push(fn);
      }
    }
  };

  const module = new Module("cost-refresh.fixture.cjs");

  const stubs = {
    './sales/materialQuantity.mjs': materialQuantity,
    './sales/MaterialQuantityInput': { MaterialQuantityInput: function MaterialQuantityInput() {} },
    react: hooks,
    "../../../shared/quotationPricing.mjs": pricing,
    "../real-sales-quotation.css": {},
    sonner: { toast: Object.assign(() => {}, {
      error() {}, success() {}, info() {}
    }) },
    "../store/materials": {
      useMaterials: () => ({
        rawMaterials: materials,
        templates: [],
        findBOMTemplate
      }),
      partCategoryMeta: Object.fromEntries(
        categories.map(c => [c, { label: c, icon: "" }])
      ),
      computeUnitPrice: () => ({
        material: 0, total: 0, withMarkup: 0,
        afterDiscount: 0, withVat: 0
      }),
      autofillBOMForType: () => []
    },
    "../store/orders": {
      resolveProductBOM: () => []
    },
    "../store/inventoryModel.js": {
      assessMaterialStock: (required, available) => ({
        status: available >= required
          ? "sufficient" : "insufficient",
        shortage: Math.max(0, required - available)
      })
    }
  };

  module.require = name => Object.hasOwn(stubs, name)
    ? stubs[name] : require(name);

  module._compile(transformSync(
    readFileSync(
      new URL("../CostEstimationPanel.tsx", import.meta.url),
      "utf8"
    ),
    { loader: "tsx", format: "cjs", jsx: "automatic" }
  ).code, "cost-refresh.fixture.cjs");

  function render() {
    for (let attempt = 0; attempt < 20; attempt++) {
      cursor = 0;
      effects = [];
      dirty = false;

      tree = module.exports.CostEstimationPanel({
        inquiry,
        qty: 10,
        serverCosting,
        initialBoms,
        onApply: value => applied.push(value),
        onDraftChange: index => changes.push(index)
      });

      for (const effect of effects) effect();

      if (!dirty) return;
    }
    throw new Error("Render did not stabilize");
  }

  function descendants(node) {
    if (!node || typeof node !== "object") return [];
    return [
      node,
      ...React.Children.toArray(node.props?.children)
        .flatMap(descendants)
    ];
  }

  function find(predicate) {
    const result = descendants(tree).find(predicate);
    assert(result, "Expected component control not found");
    return result;
  }

  function text(node) {
    if (typeof node === "string" ||
        typeof node === "number") return String(node);

    return React.Children.toArray(node?.props?.children)
      .map(text).join("");
  }

  render();

  return {
    editQuantity(value) {
      const input = find(n => typeof n.type === 'function' && n.type.name === 'MaterialQuantityInput');
      input.props.onChange(String(value));
      render();
    },

    editConfig(label, value) {
      find(n => n.props?.["aria-label"] === label)
        .props.onChange({
          currentTarget: { value: String(value) }
        });
      render();
    },

    selectProduct(index) {
      find(n => n.type === "button" &&
        text(n).startsWith("#" + (index + 1) + " ")
      ).props.onClick();
      render();
    },

    removeMaterial() {
      find(n => n.props?.title === "Remove this part")
        .props.onClick();
      render();
    },

    addMaterial(category) {
      find(n => typeof n.type === "function" &&
        n.type.name === "AddPartFooter"
      ).props.onAdd(category);
      render();
    },

    refresh(nextBoms = initialBoms) {
      materials = materials.map(m => ({
        ...m, qtyInStock: 200
      }));
      initialBoms = structuredClone(nextBoms);
      render();
    },

    snapshot() {
      find(n => n.type === "button" &&
        text(n).includes("Apply to Quotation")
      ).props.onClick();

      return structuredClone(applied.at(-1));
    },

    changes
  };
}

const line = (quantity = 1) => ({
  materialId: "1",
  partCategory: "filter_media",
  qtyConsumed: quantity
});

test("edited quantity survives inventory refresh", () => {
  const h = harness({ 0: [line()] });
  h.editQuantity(3);
  h.refresh();
  assert.equal(h.snapshot().bom[0].qtyConsumed, 3);
});

test("labor and markup survive inventory refresh", () => {
  const h = harness({ 0: [line()] });
  h.editConfig("Labor cost per unit", 450);
  h.editConfig("Markup percentage", 42);
  h.refresh();
  assert.equal(h.snapshot().costConfig.laborCost, 450);
  assert.equal(h.snapshot().costConfig.markupPct, 42);
});

test("removed material stays removed", () => {
  const h = harness({ 0: [line()] });
  h.removeMaterial();
  h.refresh();
  assert.deepEqual(h.snapshot().bom, []);
});

test("added material survives refresh", () => {
  const h = harness({ 0: [line()] });
  h.addMaterial("endcap");
  h.refresh();
  assert.equal(h.snapshot().bom.length, 2);
  assert.equal(h.snapshot().bom[1].materialId, "2");
});

test("product drafts remain independent", () => {
  const h = harness({
    0: [line(1)], 1: [line(2)]
  });

  h.editQuantity(3);
  h.editConfig("Labor cost per unit", 450);

  h.selectProduct(1);
  h.editQuantity(7);
  h.editConfig("Labor cost per unit", 600);
  h.refresh();

  h.selectProduct(0);
  assert.equal(h.snapshot().bom[0].qtyConsumed, 3);
  assert.equal(h.snapshot().costConfig.laborCost, 450);

  h.selectProduct(1);
  assert.equal(h.snapshot().bom[0].qtyConsumed, 7);
  assert.equal(h.snapshot().costConfig.laborCost, 600);
});

test("untouched product accepts late saved BOM", () => {
  const h = harness({});
  h.refresh({ 0: [line(5)] });
  assert.equal(h.snapshot().bom[0]?.qtyConsumed, 5);
});

test("switching untouched products does not block late hydration", () => {
  const h = harness({});
  h.selectProduct(1);
  h.refresh({
    0: [line(5)], 1: [line(6)]
  });

  h.selectProduct(0);
  assert.equal(h.snapshot().bom[0]?.qtyConsumed, 5);
});

test("apply callback preserves product identity and edited inputs", () => {
  const h = harness({
    0: [line()], 1: [line(2)]
  });
  h.selectProduct(1);
  h.editQuantity(4);
  h.refresh();

  const result = h.snapshot();
  assert.equal(result.productIndex, 1);
  assert.equal(result.bom[0].qtyConsumed, 4);
  assert(h.changes.includes(1));
});

test("demo mode retains its existing draft callback behavior", () => {
  const h = harness({}, false);
  h.editConfig("Labor cost per unit", 500);
  assert.equal(h.snapshot().costConfig.laborCost, 500);
  assert.deepEqual(h.changes, []);
});

test('invalid restored consumption cannot reach Apply and is not repaired into a positive requirement', () => {
  for (const value of [-0.008, Number.NaN, Infinity, '1e5']) {
    const h = harness({ 0: [line(value)] });
    assert.equal(h.snapshot(), undefined);
  }
});

test('incomplete quantity text survives refresh and cannot apply until completed', () => {
  const h = harness({ 0: [line()] });
  h.editQuantity('.');
  h.refresh();
  assert.equal(h.snapshot(), undefined);
  h.editQuantity('0.008');
  assert.equal(h.snapshot().bom[0].qtyConsumed, 0.008);
});

test('a restored zero remains a valid draft placeholder without inventing positive consumption', () => {
  const h = harness({ 0: [line(0)] });
  assert.equal(h.snapshot().bom[0].qtyConsumed, 0);
});
