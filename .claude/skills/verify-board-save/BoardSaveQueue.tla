--------------------------- MODULE BoardSaveQueue ---------------------------
EXTENDS Naturals, FiniteSets

CONSTANTS MaxPush, MaxFails, Mutation

Slots == {1, 2}

VARIABLES
    latest,
    saved,
    dropped,
    pending,
    running,
    rpc,
    rsnap,
    shown,
    fpc,
    fwait,
    fok,
    fails

vars == <<latest, saved, dropped, pending, running, rpc, rsnap, shown, fpc, fwait, fok, fails>>

Init ==
    /\ latest = 0 /\ saved = 0 /\ dropped = 0 /\ pending = 0 /\ running = 0
    /\ rpc = [s \in Slots |-> "idle"] /\ rsnap = [s \in Slots |-> 0]
    /\ shown = "saved" /\ fpc = "none" /\ fwait = 0 /\ fok = TRUE /\ fails = 0

UpToDate == saved = latest \/ latest <= dropped
Free == {s \in Slots : rpc[s] = "idle"}

Kick(p) ==
    CASE (running # 0 /\ Mutation # "noRunningGuard") \/ Free = {} ->
           pending' = p /\ UNCHANGED <<running, rpc, rsnap, shown>>
      [] p = 0 ->
           pending' = 0 /\ shown' = "saved" /\ UNCHANGED <<running, rpc, rsnap>>
      [] OTHER ->
           LET s == CHOOSE x \in Free : TRUE IN
           /\ running' = s
           /\ pending' = 0
           /\ rsnap' = [rsnap EXCEPT ![s] = p] /\ rpc' = [rpc EXCEPT ![s] = "sending"] /\ shown' = "saving"

End(s) ==
    IF Mutation = "lateRunningReset"
      THEN rpc' = [rpc EXCEPT ![s] = "returned"] /\ UNCHANGED <<running, fpc>>
      ELSE /\ rpc' = [rpc EXCEPT ![s] = "idle"]
           /\ running' = 0
           /\ fpc' = IF fpc = "waiting" /\ fwait = s THEN "wake" ELSE fpc

---------------------------------------------------------------------------
Push ==
    /\ latest < MaxPush
    /\ latest' = latest + 1
    /\ Kick(latest + 1)
    /\ UNCHANGED <<saved, dropped, fpc, fwait, fok, fails>>

Retry ==
    /\ shown = "failed"
    /\ Kick(pending)
    /\ UNCHANGED <<latest, saved, dropped, fpc, fwait, fok, fails>>

Clear ==
    /\ dropped < latest
    /\ dropped' = latest
    /\ pending' = 0
    /\ shown' = IF running = 0 THEN "saved" ELSE shown
    /\ UNCHANGED <<latest, saved, running, rpc, rsnap, fpc, fwait, fok, fails>>

SendOk(s) ==
    /\ rpc[s] = "sending"
    /\ saved' = rsnap[s]
    /\ IF pending # 0
         THEN rsnap' = [rsnap EXCEPT ![s] = pending] /\ pending' = 0 /\ shown' = "saving" /\ UNCHANGED rpc
              /\ UNCHANGED <<running, fpc>>
         ELSE End(s) /\ shown' = "saved" /\ UNCHANGED <<rsnap, pending>>
    /\ UNCHANGED <<latest, dropped, fwait, fok, fails>>

SendFail(s) ==
    /\ rpc[s] = "sending"
    /\ fails < MaxFails
    /\ fails' = fails + 1
    /\ pending' = CASE Mutation = "dropOnFail" -> pending
                    [] Mutation = "failOverwrites" -> rsnap[s]
                    [] OTHER -> IF pending = 0 THEN rsnap[s] ELSE pending
    /\ shown' = IF Mutation = "savedOnFail" THEN "saved" ELSE "failed"
    /\ End(s)
    /\ UNCHANGED <<latest, saved, dropped, rsnap, fwait, fok>>

Finally(s) ==
    /\ rpc[s] = "returned"
    /\ rpc' = [rpc EXCEPT ![s] = "idle"]
    /\ running' = 0
    /\ fpc' = IF fpc = "waiting" /\ fwait = s THEN "wake" ELSE fpc
    /\ UNCHANGED <<latest, saved, dropped, pending, rsnap, shown, fwait, fok, fails>>

FlushStart ==
    /\ fpc \in {"none", "resolved", "rejected"}
    /\ IF running # 0
         THEN fpc' = "waiting" /\ fwait' = running
              /\ UNCHANGED <<pending, running, rpc, rsnap, shown, fok>>
         ELSE IF pending # 0
           THEN Kick(pending) /\ fpc' = "waiting" /\ fwait' = running' /\ UNCHANGED fok
           ELSE fpc' = "resolved" /\ fok' = UpToDate
                /\ UNCHANGED <<pending, running, rpc, rsnap, shown, fwait>>
    /\ UNCHANGED <<latest, saved, dropped, fails>>

FlushResume ==
    /\ fpc = "wake"
    /\ CASE pending # 0 /\ running = 0 -> fpc' = "rejected" /\ UNCHANGED <<fok, fwait>>
         [] running # 0 /\ Mutation # "flushNoLoop" -> fpc' = "waiting" /\ fwait' = running /\ UNCHANGED fok
         [] OTHER -> fpc' = "resolved" /\ fok' = UpToDate /\ UNCHANGED fwait
    /\ UNCHANGED <<latest, saved, dropped, pending, running, rpc, rsnap, shown, fails>>

Next ==
    \/ Push \/ Retry \/ Clear \/ FlushStart \/ FlushResume
    \/ \E s \in Slots : SendOk(s) \/ SendFail(s) \/ Finally(s)

Spec == Init /\ [][Next]_vars
        /\ \A s \in Slots : WF_vars(SendOk(s) \/ SendFail(s)) /\ WF_vars(Finally(s))
        /\ WF_vars(FlushResume) /\ WF_vars(Retry)

---------------------------------------------------------------------------
OneInFlight == Cardinality({s \in Slots : rpc[s] = "sending"}) <= 1

NoLostEdit ==
    \/ UpToDate
    \/ pending = latest
    \/ \E s \in Slots : rpc[s] = "sending" /\ rsnap[s] = latest

SavedMeansSaved == shown = "saved" => UpToDate

FlushMeansSaved == fpc = "resolved" => fok

EventuallySaved == <>[](shown = "saved" /\ UpToDate)
=============================================================================
