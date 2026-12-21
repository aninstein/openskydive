// Independent, offline Swift translation of three selected branch patterns.
// Skydive 26.1217.1002610, ARM64. Names and signatures are analyst-assigned.
// This is not the original source or an integration API. No device or network I/O.
import CoreMedia

// 0x10008c8f0..0x10008c93c: illustrative finite-time path only.
// Keep the current deadline when the caller must defer.
struct CadenceStudy {
    let interval: Double
    let earlyAllowance: Double
    var nextTime: Double?

    mutating func advance(now: Double, allowEarly: Bool) -> Bool {
        precondition(now.isFinite && interval > 0 && earlyAllowance >= 0)
        let baseline = nextTime ?? now
        if nextTime != nil && now < baseline - (allowEarly ? earlyAllowance : 0) {
            return false
        }
        nextTime = max(baseline, now - earlyAllowance) + interval
        return true
    }
}

// 0x1002918b8..0x100291958. The caller supplies one consistent snapshot.
// Offsets 0x19 and 0x1a are deliberately unnamed. Tag 1 represents an absent
// revision in this interpretation. Equal absent tags also pass the branch.
struct CommandSnapshot {
    let revision: UInt64?
    let byte19: UInt8
    let byte1A: UInt8

    func matches(_ supplied: UInt64?) -> Bool {
        guard byte19 & 1 == 0 && byte1A != 1 else { return false }
        return revision == supplied
    }
}

// 0x100082dc8..0x100082e00. The sample has already reached the mic branch.
// Passing this predicate alone says nothing about later delivery or recognition.
func passesMicTimeCheck(muted: Bool, sample: CMTime, resumed: CMTime) -> Bool {
    !muted && sample >= resumed
}

// All values below are synthetic test inputs, not recovered configuration.
var cadence = CadenceStudy(interval: 0.125, earlyAllowance: 0.0625)
precondition(cadence.advance(now: 1, allowEarly: false))
precondition(!cadence.advance(now: 1.0625, allowEarly: false))
precondition(cadence.nextTime == 1.125)
precondition(cadence.advance(now: 1.0625, allowEarly: true))
precondition(cadence.nextTime == 1.25)
precondition(cadence.advance(now: 3, allowEarly: false))
precondition(cadence.nextTime == 3.0625)

let revisions: [UInt64?] = [nil, 7, 8]
var comparisons = 0
for actual in revisions {
    for supplied in revisions {
        for guard19 in UInt8(0)...1 {
            for guard1A in UInt8(0)...1 {
                let snapshot = CommandSnapshot(revision: actual, byte19: guard19, byte1A: guard1A)
                let expected = guard19 == 0 && guard1A == 0 && actual == supplied
                precondition(snapshot.matches(supplied) == expected)
                comparisons += 1
            }
        }
    }
}
let resume = CMTime(value: 100, timescale: 1000)
for time in [99, 100, 101] {
    let sample = CMTime(value: Int64(time), timescale: 1000)
    precondition(passesMicTimeCheck(muted: false, sample: sample, resumed: resume) == (time >= 100))
    precondition(!passesMicTimeCheck(muted: true, sample: sample, resumed: resume))
}
print("Branch study passed: 7 timing checks, \(comparisons) snapshot cases, 6 microphone checks.")
