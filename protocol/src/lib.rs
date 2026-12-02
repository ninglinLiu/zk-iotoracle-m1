use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

pub const SLOT_COUNT: u16 = 64;
const DEPTH: usize = 6;
const TASK_DOMAIN: &[u8] = b"zk-iotoracle/m1/task/v1\0";
pub const NUMERIC: u8 = 1;
pub const SOURCE_MISSING: u8 = 2;
pub type Hash = [u8; 32];

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
pub struct TaskSpec {
    pub device_id: u32,
    pub channel_id: u32,
    pub start_time: u64,
    pub interval_seconds: u32,
    pub slot_count: u16,
}

impl TaskSpec {
    pub fn digest(&self) -> Hash {
        let mut bytes = Vec::from(TASK_DOMAIN);
        bytes.extend_from_slice(&self.device_id.to_be_bytes());
        bytes.extend_from_slice(&self.channel_id.to_be_bytes());
        bytes.extend_from_slice(&self.start_time.to_be_bytes());
        bytes.extend_from_slice(&self.interval_seconds.to_be_bytes());
        bytes.extend_from_slice(&self.slot_count.to_be_bytes());
        // Algorithm ID 1 denotes the signed, integer mean in millidegrees Celsius.
        bytes.push(1);
        sha256(&bytes)
    }
}

#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
pub struct Leaf {
    pub slot: u16,
    pub missing: bool,
    pub value_milli_c: i32,
}

impl Leaf {
    fn digest(&self, task_digest: Hash) -> Hash {
        let mut bytes = [0; 40];
        bytes[1..33].copy_from_slice(&task_digest);
        bytes[33..35].copy_from_slice(&self.slot.to_be_bytes());
        bytes[35] = u8::from(self.missing);
        bytes[36..40].copy_from_slice(&self.value_milli_c.to_be_bytes());
        sha256(&bytes)
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Witness {
    Numeric(Vec<Leaf>),
    SourceMissing { leaf: Leaf, path: Vec<Hash> },
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Input {
    pub spec: TaskSpec,
    pub root: Hash,
    pub snapshot_id: u64,
    pub chain_id: u64,
    pub contract: [u8; 20],
    pub nonce: u64,
    pub witness: Witness,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Rejection {
    InvalidTask,
    InvalidDomain,
    WrongSlotCount,
    WrongSlotOrder,
    NonNumericLeaf,
    NonCanonicalMissing,
    OutOfWindow,
    WrongPathLength,
    RootMismatch,
}

#[derive(Debug, PartialEq, Eq)]
pub struct PublicValues {
    pub kind: u8,
    pub task_digest: Hash,
    pub root: Hash,
    pub snapshot_id: u64,
    pub slot_count: u16,
    pub payload: i64,
    pub coverage: u16,
    pub chain_id: u64,
    pub contract: [u8; 20],
    pub nonce: u64,
}

impl PublicValues {
    pub fn abi_encode(&self) -> [u8; 320] {
        let mut out = [0; 320];
        out[31] = self.kind;
        out[32..64].copy_from_slice(&self.task_digest);
        out[64..96].copy_from_slice(&self.root);
        out[120..128].copy_from_slice(&self.snapshot_id.to_be_bytes());
        out[158..160].copy_from_slice(&self.slot_count.to_be_bytes());
        if self.payload < 0 {
            out[160..184].fill(0xff);
        }
        out[184..192].copy_from_slice(&self.payload.to_be_bytes());
        out[222..224].copy_from_slice(&self.coverage.to_be_bytes());
        out[248..256].copy_from_slice(&self.chain_id.to_be_bytes());
        out[268..288].copy_from_slice(&self.contract);
        out[312..320].copy_from_slice(&self.nonce.to_be_bytes());
        out
    }
}

pub fn evaluate(input: &Input) -> Result<PublicValues, Rejection> {
    let spec = input.spec;
    if spec.slot_count != SLOT_COUNT
        || spec.interval_seconds == 0
        || spec
            .start_time
            .checked_add(u64::from(spec.interval_seconds) * 63)
            .is_none()
    {
        return Err(Rejection::InvalidTask);
    }
    if input.chain_id == 0 || input.contract == [0; 20] || input.nonce == 0 {
        return Err(Rejection::InvalidDomain);
    }
    let task_digest = spec.digest();
    let (kind, payload, coverage) = match &input.witness {
        Witness::Numeric(leaves) => {
            if leaves.len() != usize::from(SLOT_COUNT) {
                return Err(Rejection::WrongSlotCount);
            }
            let mut sum = 0_i64;
            let mut hashes = Vec::with_capacity(leaves.len());
            for (index, leaf) in leaves.iter().enumerate() {
                if usize::from(leaf.slot) != index {
                    return Err(Rejection::WrongSlotOrder);
                }
                if leaf.missing {
                    return Err(Rejection::NonNumericLeaf);
                }
                sum += i64::from(leaf.value_milli_c);
                hashes.push(leaf.digest(task_digest));
            }
            while hashes.len() > 1 {
                hashes = hashes
                    .chunks_exact(2)
                    .map(|pair| parent(pair[0], pair[1]))
                    .collect();
            }
            if hashes[0] != input.root {
                return Err(Rejection::RootMismatch);
            }
            (NUMERIC, sum / i64::from(SLOT_COUNT), SLOT_COUNT)
        }
        Witness::SourceMissing { leaf, path } => {
            if leaf.slot >= SLOT_COUNT {
                return Err(Rejection::OutOfWindow);
            }
            if !leaf.missing || leaf.value_milli_c != 0 {
                return Err(Rejection::NonCanonicalMissing);
            }
            if path.len() != DEPTH {
                return Err(Rejection::WrongPathLength);
            }
            let mut digest = leaf.digest(task_digest);
            for (level, sibling) in path.iter().enumerate() {
                digest = if (leaf.slot >> level) & 1 == 0 {
                    parent(digest, *sibling)
                } else {
                    parent(*sibling, digest)
                };
            }
            if digest != input.root {
                return Err(Rejection::RootMismatch);
            }
            (SOURCE_MISSING, i64::from(leaf.slot), 0)
        }
    };
    Ok(PublicValues {
        kind,
        payload,
        coverage,
        task_digest,
        root: input.root,
        snapshot_id: input.snapshot_id,
        slot_count: SLOT_COUNT,
        chain_id: input.chain_id,
        contract: input.contract,
        nonce: input.nonce,
    })
}

fn sha256(bytes: &[u8]) -> Hash {
    Sha256::digest(bytes).into()
}

fn parent(left: Hash, right: Hash) -> Hash {
    let mut bytes = [0; 65];
    bytes[0] = 1;
    bytes[1..33].copy_from_slice(&left);
    bytes[33..65].copy_from_slice(&right);
    sha256(&bytes)
}
