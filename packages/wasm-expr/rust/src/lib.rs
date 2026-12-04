//! Rose expression evaluator compiled to WebAssembly.
//!
//! Implements the same expression language as `@rose/runtime`'s
//! `script/expr.ts` with identical semantics, exposed through a minimal JSON
//! ABI instead of wasm-bindgen:
//!
//! - `rose_alloc(len) -> ptr` (null on failure)
//! - `rose_free(ptr, len)`
//! - `rose_eval(ptr, len) -> i64` packing `(ptr: u32) | (len: u32) << 32`
//!   (input and output are UTF-8 JSON in linear memory)
//!
//! Input is `{"expr": <Expr>, "vars": {...}}`. Output is the resulting JSON
//! value, or `{"error": "<message>"}` on failure. Evaluation results are
//! always primitives, so the error shape can never collide with a result.

use serde::Deserialize;
use serde_json::{json, Map, Value as JsonValue};
use std::alloc::{alloc, dealloc, Layout};
use std::cmp::Ordering;

/// Mirrors `Expr` from `packages/runtime/src/script/source.ts`.
#[derive(Deserialize)]
#[serde(tag = "kind")]
enum Expr {
    #[serde(rename = "lit")]
    Lit { value: JsonValue },
    #[serde(rename = "var")]
    Var { name: String },
    #[serde(rename = "unary")]
    Unary { op: String, expr: Box<Expr> },
    #[serde(rename = "binary")]
    Binary {
        op: String,
        left: Box<Expr>,
        right: Box<Expr>,
    },
}

#[derive(Deserialize)]
struct EvalInput {
    expr: Expr,
    #[serde(default)]
    vars: Map<String, JsonValue>,
}

#[derive(Deserialize)]
struct BatchInput {
    #[serde(default)]
    vars: Map<String, JsonValue>,
    exprs: Vec<Expr>,
}

struct EvalError(String);

/// Story truthiness matches JavaScript's Boolean(): false, 0, "", null.
fn truthy(value: &JsonValue) -> bool {
    match value {
        JsonValue::Null => false,
        JsonValue::Bool(inner) => *inner,
        JsonValue::Number(inner) => inner.as_f64().is_some_and(|number| number != 0.0),
        JsonValue::String(inner) => !inner.is_empty(),
        // JavaScript's Boolean() accepts every array and object.
        JsonValue::Array(_) | JsonValue::Object(_) => true,
    }
}

/// Arithmetic requires a JSON number; anything else is an error instead of a
/// silent NaN, matching `asNumber` in the TypeScript evaluator.
fn as_number(value: &JsonValue) -> Result<f64, EvalError> {
    match value {
        JsonValue::Number(inner) => Ok(inner.as_f64().unwrap_or(0.0)),
        _ => Err(EvalError("Expression expects a finite number.".into())),
    }
}

/// JavaScript `===`. Arrays and objects compare by reference there, so two
/// distinct parsed values are never strictly equal; this mirrors that.
fn strict_equal(left: &JsonValue, right: &JsonValue) -> bool {
    match (left, right) {
        (JsonValue::Null, JsonValue::Null) => true,
        (JsonValue::Bool(a), JsonValue::Bool(b)) => a == b,
        (JsonValue::Number(a), JsonValue::Number(b)) => match (a.as_f64(), b.as_f64()) {
            (Some(a), Some(b)) => a == b,
            _ => false,
        },
        (JsonValue::String(a), JsonValue::String(b)) => a == b,
        _ => false,
    }
}

/// `<`-family comparisons only work when both sides share one primitive type;
/// mismatches compare as false rather than coercing. Strings compare by UTF-8
/// byte order, which matches JavaScript's UTF-16 code-unit order for all code
/// points outside the surrogate range.
fn compare_ordered(op: &str, left: &JsonValue, right: &JsonValue) -> bool {
    let ordering = match (left, right) {
        (JsonValue::Number(a), JsonValue::Number(b)) => match (a.as_f64(), b.as_f64()) {
            // JSON numbers are never NaN, so the total order always exists.
            (Some(a), Some(b)) => a.partial_cmp(&b).unwrap_or(Ordering::Equal),
            _ => return false,
        },
        (JsonValue::String(a), JsonValue::String(b)) => a.as_bytes().cmp(b.as_bytes()),
        _ => return false,
    };
    match op {
        "<" => ordering == Ordering::Less,
        "<=" => ordering != Ordering::Greater,
        ">" => ordering == Ordering::Greater,
        ">=" => ordering != Ordering::Less,
        _ => false,
    }
}

fn eval(expr: &Expr, vars: &Map<String, JsonValue>) -> Result<JsonValue, EvalError> {
    match expr {
        Expr::Lit { value } => Ok(value.clone()),
        Expr::Var { name } => Ok(vars.get(name).cloned().unwrap_or(JsonValue::Null)),
        Expr::Unary { op, expr: inner } => {
            let value = eval(inner, vars)?;
            match op.as_str() {
                "!" => Ok(JsonValue::Bool(!truthy(&value))),
                "-" => Ok(json!(as_number(&value)? * -1.0)),
                other => Err(EvalError(format!("Unknown operator: {other}"))),
            }
        }
        Expr::Binary { op, left, right } => {
            // Logical operators short-circuit, just like JavaScript.
            if op == "&&" {
                let left_truthy = truthy(&eval(left, vars)?);
                let result =
                    left_truthy && truthy(&eval(right, vars)?);
                return Ok(JsonValue::Bool(result));
            }
            if op == "||" {
                let left_truthy = truthy(&eval(left, vars)?);
                let result =
                    left_truthy || truthy(&eval(right, vars)?);
                return Ok(JsonValue::Bool(result));
            }
            let left_value = eval(left, vars)?;
            let right_value = eval(right, vars)?;
            match op.as_str() {
                "==" => Ok(JsonValue::Bool(strict_equal(&left_value, &right_value))),
                "!=" => Ok(JsonValue::Bool(!strict_equal(&left_value, &right_value))),
                "<" | "<=" | ">" | ">=" => {
                    Ok(JsonValue::Bool(compare_ordered(op, &left_value, &right_value)))
                }
                "+" => Ok(json!(as_number(&left_value)? + as_number(&right_value)?)),
                "-" => Ok(json!(as_number(&left_value)? - as_number(&right_value)?)),
                "*" => Ok(json!(as_number(&left_value)? * as_number(&right_value)?)),
                // Both operands are validated first, matching the JavaScript
                // evaluator: `'foo' / 0` throws even though zero divides.
                "/" => {
                    let dividend = as_number(&left_value)?;
                    let divisor = as_number(&right_value)?;
                    if divisor == 0.0 {
                        Ok(json!(0))
                    } else {
                        Ok(json!(dividend / divisor))
                    }
                }
                "%" => {
                    let dividend = as_number(&left_value)?;
                    let divisor = as_number(&right_value)?;
                    if divisor == 0.0 {
                        Ok(json!(0))
                    } else {
                        // Rust's f64 rem matches JavaScript's % (fmod) semantics.
                        Ok(json!(dividend % divisor))
                    }
                }
                other => Err(EvalError(format!("Unknown operator: {other}"))),
            }
        }
    }
}

/// Allocates `len` bytes with one-byte alignment in linear memory.
#[no_mangle]
pub extern "C" fn rose_alloc(len: usize) -> *mut u8 {
    if len == 0 || len > isize::MAX as usize {
        return std::ptr::null_mut();
    }
    unsafe { alloc(Layout::from_size_align_unchecked(len, 1)) }
}

/// Frees a block returned by `rose_alloc`.
#[no_mangle]
pub extern "C" fn rose_free(ptr: *mut u8, len: usize) {
    if ptr.is_null() || len == 0 {
        return;
    }
    unsafe { dealloc(ptr, Layout::from_size_align_unchecked(len, 1)) };
}

/// Shared JSON ABI plumbing: decodes the request, runs the handler, and
/// encodes the result (or `{"error": ...}`) into a fresh caller-owned block.
fn respond(handler: impl FnOnce() -> Result<JsonValue, EvalError>) -> i64 {
    let outcome = handler();
    let output = match outcome {
        Ok(value) => {
            // Non-finite floats (overflow to +/-inf) serialize as null, which
            // matches how the same value behaves in a JSON round trip.
            serde_json::to_string(&value)
                .unwrap_or_else(|_| r#"{"error":"serializing result failed"}"#.to_string())
        }
        Err(EvalError(message)) => {
            let encoded = serde_json::to_string(&message)
                .unwrap_or_else(|_| "\"evaluation failed\"".to_string());
            format!("{{\"error\":{encoded}}}")
        }
    };
    let bytes = output.into_bytes();
    let len = bytes.len();
    let out_ptr = rose_alloc(len);
    if out_ptr.is_null() {
        return -1;
    }
    unsafe { std::ptr::copy_nonoverlapping(bytes.as_ptr(), out_ptr, len) };
    ((out_ptr as u64) | ((len as u64) << 32)) as i64
}

fn decode(ptr: *const u8, len: usize) -> Result<String, EvalError> {
    let bytes = if ptr.is_null() {
        &[][..]
    } else {
        unsafe { std::slice::from_raw_parts(ptr, len) }
    };
    String::from_utf8(bytes.to_vec()).map_err(|error| EvalError(error.to_string()))
}

/// Evaluates the JSON document at (`ptr`, `len`) and returns the JSON result
/// packed as `(ptr: u32) | (len: u32) << 32`. The caller owns both blocks.
#[no_mangle]
pub extern "C" fn rose_eval(ptr: *const u8, len: usize) -> i64 {
    respond(|| {
        let text = decode(ptr, len)?;
        let input: EvalInput =
            serde_json::from_str(&text).map_err(|error| EvalError(error.to_string()))?;
        eval(&input.expr, &input.vars)
    })
}

/// Batch variant: evaluates many expressions against one variable set in a
/// single boundary crossing. Input is `{"vars": {...}, "exprs": [...]}`;
/// the output is an array where a failed entry becomes `{"error": "..."}`.
#[no_mangle]
pub extern "C" fn rose_eval_batch(ptr: *const u8, len: usize) -> i64 {
    respond(|| {
        let text = decode(ptr, len)?;
        let input: BatchInput =
            serde_json::from_str(&text).map_err(|error| EvalError(error.to_string()))?;
        let values: Vec<JsonValue> = input
            .exprs
            .iter()
            .map(|expr| match eval(expr, &input.vars) {
                Ok(value) => value,
                Err(EvalError(message)) => json!({ "error": message }),
            })
            .collect();
        Ok(json!(values))
    })
}
