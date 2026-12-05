/**
 * Program IDL in camelCase format in order to be used in JS/TS.
 *
 * Note that this is only a type helper and is not the actual IDL. The original
 * IDL can be found at `target/idl/ticket_hook.json`.
 */
export type TicketHook = {
  "address": "9j86dxPZnLhA6vpDtb9or6ZDuAGa9nZmLrLYuU1P269W",
  "metadata": {
    "name": "ticketHook",
    "version": "0.1.0",
    "spec": "0.1.0",
    "description": "Created with Anchor"
  },
  "instructions": [
    {
      "name": "initializeExtraAccountMetaList",
      "docs": [
        "Creates the `ExtraAccountMetaList` PDA Token-2022 reads before invoking the hook.",
        "Extra accounts: the escrow program and its listing PDA `[\"listing\", mint]`."
      ],
      "discriminator": [
        92,
        197,
        174,
        197,
        41,
        124,
        19,
        3
      ],
      "accounts": [
        {
          "name": "payer",
          "writable": true,
          "signer": true
        },
        {
          "name": "extraAccountMetaList",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  120,
                  116,
                  114,
                  97,
                  45,
                  97,
                  99,
                  99,
                  111,
                  117,
                  110,
                  116,
                  45,
                  109,
                  101,
                  116,
                  97,
                  115
                ]
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ]
          }
        },
        {
          "name": "mint"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "transferHook",
      "discriminator": [
        105,
        37,
        101,
        197,
        75,
        251,
        102,
        26
      ],
      "accounts": [
        {
          "name": "sourceToken"
        },
        {
          "name": "mint"
        },
        {
          "name": "destinationToken"
        },
        {
          "name": "owner"
        },
        {
          "name": "extraAccountMetaList",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  101,
                  120,
                  116,
                  114,
                  97,
                  45,
                  97,
                  99,
                  99,
                  111,
                  117,
                  110,
                  116,
                  45,
                  109,
                  101,
                  116,
                  97,
                  115
                ]
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ]
          }
        },
        {
          "name": "escrowProgram",
          "address": "319EoWmpQ6ErZgP4EPzY4773edZzxC7p1zYVTxQwPRH9"
        },
        {
          "name": "listing",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  108,
                  105,
                  115,
                  116,
                  105,
                  110,
                  103
                ]
              },
              {
                "kind": "account",
                "path": "mint"
              }
            ],
            "program": {
              "kind": "const",
              "value": [
                29,
                192,
                176,
                68,
                193,
                41,
                14,
                3,
                209,
                61,
                197,
                189,
                110,
                143,
                143,
                123,
                193,
                45,
                78,
                184,
                22,
                131,
                222,
                250,
                160,
                178,
                254,
                200,
                132,
                33,
                111,
                248
              ]
            }
          }
        }
      ],
      "args": [
        {
          "name": "amount",
          "type": "u64"
        }
      ]
    }
  ],
  "errors": [
    {
      "code": 6000,
      "name": "transferNotThroughEscrow",
      "msg": "Ticket transfers must go through the resale escrow vault"
    },
    {
      "code": 6001,
      "name": "isNotCurrentlyTransferring",
      "msg": "The transfer hook was invoked outside of a token transfer"
    },
    {
      "code": 6002,
      "name": "depositWithoutListing",
      "msg": "Tickets can only enter escrow through list_ticket"
    }
  ]
};
