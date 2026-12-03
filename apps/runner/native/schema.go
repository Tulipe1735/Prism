package main

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"unicode/utf8"

	"github.com/santhosh-tekuri/jsonschema/v6"
	"golang.org/x/text/message"
)

//go:embed server-schemas.json
var generatedSchemas []byte

var serverSchemas = compileServerSchemas()

func compileServerSchemas() map[string]*jsonschema.Schema {
	var documents map[string]any
	if err := json.Unmarshal(generatedSchemas, &documents); err != nil {
		panic(err)
	}
	compiler := jsonschema.NewCompiler()
	compiler.AssertFormat()
	compiler.AssertVocabs()
	compiler.RegisterVocabulary(&jsonschema.Vocabulary{
		URL: "urn:prism:string-length",
		Compile: func(_ *jsonschema.CompilerContext, object map[string]any) (jsonschema.SchemaExt, error) {
			if limit, ok := object["maxTotalStringLength"].(float64); ok {
				return stringLengthLimit{keyword: "maxTotalStringLength", limit: int(limit)}, nil
			}
			if limit, ok := object["maxUTF16Length"].(float64); ok {
				return stringLengthLimit{keyword: "maxUTF16Length", limit: int(limit)}, nil
			}
			return nil, nil
		},
	})
	schemas := make(map[string]*jsonschema.Schema, len(documents))
	for name, document := range documents {
		url := "urn:prism:" + name
		if err := compiler.AddResource(url, document); err != nil {
			panic(err)
		}
		schemas[name] = compiler.MustCompile(url)
	}
	return schemas
}

func decodeServerMessage(data []byte, schema string, destination any) error {
	if !utf8.Valid(data) {
		return fmt.Errorf("invalid UTF-8 in %s", schema)
	}
	var value any
	if err := json.Unmarshal(data, &value); err != nil {
		return err
	}
	if err := serverSchemas[schema].Validate(value); err != nil {
		return err
	}
	// Decode the validated object itself. Decoding the original JSON into a
	// struct can merge duplicate objects that validation saw as a single value.
	normalized, err := json.Marshal(value)
	if err != nil {
		return err
	}
	return json.Unmarshal(normalized, destination)
}

// JavaScript measures strings in UTF-16 code units. JSON Schema maxLength
// counts Unicode code points, and has no equivalent to SkillFiles' total cap.
type stringLengthLimit struct {
	keyword string
	limit   int
}

func utf16Length(text string) int {
	length := 0
	for _, char := range text {
		length++
		if char > 0xFFFF {
			length++
		}
	}
	return length
}

func (rule stringLengthLimit) Validate(ctx *jsonschema.ValidatorContext, value any) {
	switch value := value.(type) {
	case string:
		if utf16Length(value) > rule.limit {
			ctx.AddError(rule)
		}
	case map[string]any:
		length := 0
		for _, entry := range value {
			text, _ := entry.(string)
			length += utf16Length(text)
			if length > rule.limit {
				ctx.AddError(rule)
				return
			}
		}
	}
}

func (rule stringLengthLimit) KeywordPath() []string { return []string{rule.keyword} }

func (rule stringLengthLimit) LocalizedString(p *message.Printer) string {
	return p.Sprintf("string length exceeds %d", rule.limit)
}
