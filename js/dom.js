// el('button', { class: 'primary', onclick: fn, disabled: true }, 'Save', otherNode)
// Attributes are set with setAttribute and children are appended as text or nodes,
// so labels and journal text can never be parsed as HTML.
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? '' : String(value));
  }
  return appendChildren(node, children);
}

// Replaces a node's children, with the same rules as el(): nulls and false are skipped and
// nested lists are flattened. (Plain replaceChildren would show null as the text "null".)
export function setChildren(node, ...children) {
  node.replaceChildren();
  return appendChildren(node, children);
}

function appendChildren(node, children) {
  for (const child of children.flat(Infinity)) {
    if (child == null || child === false) continue;
    node.append(child instanceof Node ? child : String(child));
  }
  return node;
}
