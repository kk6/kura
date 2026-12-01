---------------------------- MODULE CrashSafeMove ----------------------------
EXTENDS Naturals, FiniteSets

CONSTANTS MaxCrashes, MaxApplyFails, MaxOpFails, Mutation

Modes == {"move", "caseOnly", "copy"}
Locs == {"src", "tmp", "dst"}
Contents == {"none", "partial", "full"}

VARIABLES
    mode,
    file,
    pending,
    db,
    pc,
    ctx,
    crashes, applyFails, opFails

vars == <<mode, file, pending, db, pc, ctx, crashes, applyFails, opFails>>
counters == <<crashes, applyFails, opFails>>

Rename(from, to) == file' = [file EXCEPT ![from] = "none", ![to] = file[from]]

ApplyDb == IF mode = "copy" /\ ctx = "recovery" THEN db ELSE "dst"

Init ==
    /\ mode \in Modes
    /\ file = [l \in Locs |-> IF l = "src" THEN "full" ELSE "none"]
    /\ pending = FALSE
    /\ db = IF mode = "copy" THEN "none" ELSE "src"
    /\ pc = "start"
    /\ ctx = "transfer"
    /\ crashes = 0 /\ applyFails = 0 /\ opFails = 0

---------------------------------------------------------------------------
Record ==
    /\ pc = "start"
    /\ IF Mutation = "renameBeforeRecord" /\ mode = "move"
         THEN Rename("src", "dst") /\ pc' = "renamedUnrecorded" /\ UNCHANGED pending
         ELSE pending' = TRUE /\ pc' = "recorded" /\ UNCHANGED file
    /\ UNCHANGED <<mode, db, ctx, counters>>

RecordLate ==
    /\ pc = "renamedUnrecorded"
    /\ pending' = TRUE /\ pc' = "renamed"
    /\ UNCHANGED <<mode, file, db, ctx, counters>>

RenameSrcDst ==
    /\ pc = "recorded" /\ mode = "move"
    /\ Rename("src", "dst") /\ pc' = "renamed"
    /\ UNCHANGED <<mode, pending, db, ctx, counters>>

RenameSrcTmp ==
    /\ pc = "recorded" /\ mode = "caseOnly"
    /\ Rename("src", "tmp") /\ pc' = "tmpReady"
    /\ UNCHANGED <<mode, pending, db, ctx, counters>>

CopyBegin ==
    /\ pc = "recorded" /\ mode = "copy"
    /\ LET to == IF Mutation = "copyIntoDst" THEN "dst" ELSE "tmp"
       IN file' = [file EXCEPT ![to] = "partial"]
    /\ pc' = "copying"
    /\ UNCHANGED <<mode, pending, db, ctx, counters>>

CopyEnd ==
    /\ pc = "copying"
    /\ IF Mutation = "copyIntoDst"
         THEN file' = [file EXCEPT !["dst"] = "full"] /\ pc' = "renamed"
         ELSE file' = [file EXCEPT !["tmp"] = "full"] /\ pc' = "tmpReady"
    /\ UNCHANGED <<mode, pending, db, ctx, counters>>

RenameTmpDst ==
    /\ pc = "tmpReady"
    /\ Rename("tmp", "dst") /\ pc' = "renamed"
    /\ UNCHANGED <<mode, pending, db, ctx, counters>>

OpFails ==
    /\ pc \in {"recorded", "copying", "tmpReady"}
    /\ opFails < MaxOpFails
    /\ opFails' = opFails + 1
    /\ pc' = "settle" /\ ctx' = "transfer"
    /\ UNCHANGED <<mode, file, pending, db, crashes, applyFails>>

FinishCommit ==
    IF Mutation = "dropBeforeApply"
      THEN pending' = FALSE /\ pc' = "applyAfterDrop" /\ UNCHANGED db
      ELSE db' = ApplyDb /\ pending' = FALSE /\ pc' = "done"

ApplyAfterDrop ==
    /\ pc = "applyAfterDrop"
    /\ db' = ApplyDb /\ pc' = "done"
    /\ UNCHANGED <<mode, file, pending, ctx, counters>>

Finish ==
    /\ pc = "renamed"
    /\ \/ FinishCommit /\ UNCHANGED applyFails /\ UNCHANGED ctx
       \/ /\ applyFails < MaxApplyFails
          /\ applyFails' = applyFails + 1
          /\ pc' = "settle" /\ ctx' = "transfer"
          /\ UNCHANGED <<db, pending>>
    /\ UNCHANGED <<mode, file, crashes, opFails>>

---------------------------------------------------------------------------
Settle ==
    /\ pc = "settle"
    /\ IF file["tmp"] # "none" /\ Mutation # "settleIgnoresTmp"
         THEN
              /\ IF mode = "copy" \/ Mutation = "settleRemovesTmp"
                   THEN file' = [file EXCEPT !["tmp"] = "none"]
                   ELSE Rename("tmp", "src")
              /\ pc' = "settleDrop"
              /\ UNCHANGED <<db, pending, applyFails>>
         ELSE LET atDst == file["dst"] # "none"
                  atSrc == mode # "copy" /\ file["src"] # "none"
              IN  \/ /\ ~atSrc /\ atDst
                     /\ \/ FinishCommit /\ UNCHANGED applyFails
                        \/ /\ applyFails < MaxApplyFails
                           /\ applyFails' = applyFails + 1
                           /\ pc' = "applyErr"
                           /\ UNCHANGED <<db, pending>>
                  \/ /\ atSrc /\ ~atDst
                     /\ pending' = FALSE /\ pc' = "done"
                     /\ UNCHANGED <<db, applyFails>>
                  \/ /\ ~atSrc /\ ~atDst /\ mode = "copy"
                     /\ pending' = FALSE /\ pc' = "done"
                     /\ UNCHANGED <<db, applyFails>>
                  \/ /\ ~((~atSrc /\ atDst) \/ (atSrc /\ ~atDst) \/ (~atSrc /\ ~atDst /\ mode = "copy"))
                     /\ pc' = "left"
                     /\ UNCHANGED <<db, pending, applyFails>>
              /\ UNCHANGED file
    /\ UNCHANGED <<mode, ctx, crashes, opFails>>

SettleDrop ==
    /\ pc = "settleDrop"
    /\ pending' = FALSE /\ pc' = "done"
    /\ UNCHANGED <<mode, file, db, ctx, counters>>

Recover ==
    /\ pc = "recover"
    /\ ctx' = "recovery"
    /\ pc' = IF pending THEN "settle" ELSE "done"
    /\ UNCHANGED <<mode, file, pending, db, counters>>

Reopen ==
    /\ pc \in {"applyErr", "left"}
    /\ pc' = "recover"
    /\ UNCHANGED <<mode, file, pending, db, ctx, counters>>

Crash ==
    /\ crashes < MaxCrashes
    /\ crashes' = crashes + 1
    /\ pc' = "recover"
    /\ UNCHANGED <<mode, file, pending, db, ctx, applyFails, opFails>>

Progress ==
    \/ Record \/ RecordLate \/ RenameSrcDst \/ RenameSrcTmp \/ CopyBegin \/ CopyEnd
    \/ RenameTmpDst \/ OpFails \/ Finish \/ ApplyAfterDrop
    \/ Settle \/ SettleDrop \/ Recover \/ Reopen

Next == Progress \/ Crash

Spec == Init /\ [][Next]_vars /\ WF_vars(Progress)

---------------------------------------------------------------------------
TypeOK ==
    /\ mode \in Modes
    /\ file \in [Locs -> Contents]
    /\ pending \in BOOLEAN
    /\ db \in {"src", "dst", "none"}

NoLoss ==
    IF mode = "copy"
      THEN file["src"] = "full"
      ELSE Cardinality({l \in Locs : file[l] = "full"}) = 1

NoPartialAtDst == file["dst"] # "partial"

SettledConsistent ==
    ~pending =>
        /\ file["tmp"] = "none"
        /\ IF mode = "copy"
             THEN db = "dst" => file["dst"] = "full"
             ELSE file[db] = "full"

NeverUndecided == pc # "left"

EventuallySettled == <>[](~pending /\ pc = "done")
=============================================================================
