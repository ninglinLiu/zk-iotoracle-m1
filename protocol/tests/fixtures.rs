use iotoracle_protocol::{evaluate, Input, Rejection, Witness};

#[test]
fn matches_the_independent_python_reference() {
    let expected: serde_json::Value =
        serde_json::from_str(include_str!("../../fixtures/expected.json")).unwrap();
    for (name, raw) in [
        ("numeric", include_str!("../../fixtures/numeric.json")),
        (
            "source_missing",
            include_str!("../../fixtures/source_missing.json"),
        ),
    ] {
        let input: Input = serde_json::from_str(raw).unwrap();
        let actual = evaluate(&input).unwrap();
        assert_eq!(actual.payload, expected[name]["payload"].as_i64().unwrap());
        let abi: String = actual
            .abi_encode()
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect();
        assert_eq!(
            format!("0x{abi}"),
            expected[name]["public_values"].as_str().unwrap()
        );
    }
}

#[test]
fn rejects_invalid_numeric_witnesses() {
    let fixture: Input = serde_json::from_str(include_str!("../../fixtures/numeric.json")).unwrap();
    let cases: [(fn(&mut Input), Rejection); 4] = [
        (|i| i.root[0] ^= 1, Rejection::RootMismatch),
        (
            |i| {
                if let Witness::Numeric(x) = &mut i.witness {
                    x[0].value_milli_c += 1
                }
            },
            Rejection::RootMismatch,
        ),
        (
            |i| {
                if let Witness::Numeric(x) = &mut i.witness {
                    x.swap(0, 1)
                }
            },
            Rejection::WrongSlotOrder,
        ),
        (
            |i| {
                if let Witness::Numeric(x) = &mut i.witness {
                    x[0].missing = true
                }
            },
            Rejection::NonNumericLeaf,
        ),
    ];
    for (apply, reason) in cases {
        let mut input = fixture.clone();
        apply(&mut input);
        assert_eq!(evaluate(&input), Err(reason));
    }
}

#[test]
fn rejects_invalid_missing_witnesses() {
    let fixture: Input =
        serde_json::from_str(include_str!("../../fixtures/source_missing.json")).unwrap();
    let cases: [(fn(&mut Input), Rejection); 5] = [
        (
            |i| {
                if let Witness::SourceMissing { leaf, .. } = &mut i.witness {
                    leaf.slot = 64
                }
            },
            Rejection::OutOfWindow,
        ),
        (
            |i| {
                if let Witness::SourceMissing { leaf, .. } = &mut i.witness {
                    leaf.slot = 16
                }
            },
            Rejection::RootMismatch,
        ),
        (
            |i| {
                if let Witness::SourceMissing { leaf, .. } = &mut i.witness {
                    leaf.missing = false
                }
            },
            Rejection::NonCanonicalMissing,
        ),
        (
            |i| {
                if let Witness::SourceMissing { path, .. } = &mut i.witness {
                    path[0][0] ^= 1
                }
            },
            Rejection::RootMismatch,
        ),
        (|i| i.spec.device_id += 1, Rejection::RootMismatch),
    ];
    for (apply, reason) in cases {
        let mut input = fixture.clone();
        apply(&mut input);
        assert_eq!(evaluate(&input), Err(reason));
    }
}
